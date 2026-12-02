import type {
  CreatePurchaseReturnRequest,
  ListPurchaseReturnsQuery,
  PurchaseReturnView,
} from '@wistally/contracts';
import type {
  AuditLogRepository,
  DocumentSequenceRepository,
  GoodsReceiptRepository,
  InventoryRepository,
  PurchaseReturn,
  PurchaseReturnListRow,
  PurchaseReturnRepository,
} from '@wistally/domain';
import { PurchaseReturn as PurchaseReturnModel } from '@wistally/domain';
import type { Clock, IdGenerator, Result, UnitOfWork } from '@wistally/kernel';
import { Quantity, fail, failWith, ok } from '@wistally/kernel';

import { periodKeyOf } from '../accounting/journals.js';
import type { PostingService } from '../accounting/posting.js';
import { balanceKey, lockBalances, persistMovement } from '../inventory/posting.js';
import type { PurchaseOrderCommand } from './orders.js';

export interface CreatePurchaseReturnInput
  extends CreatePurchaseReturnRequest,
    PurchaseOrderCommand {}

export function toPurchaseReturnView(row: PurchaseReturnListRow): PurchaseReturnView {
  const props = row.purchaseReturn.snapshot;
  return {
    id: props.id,
    docNo: props.docNo,
    goodsReceiptId: props.goodsReceiptId,
    receiptDocNo: row.receiptDocNo,
    purchaseOrderId: props.purchaseOrderId,
    supplierPartyId: props.supplierPartyId,
    supplierCode: row.supplierCode,
    supplierName: row.supplierName,
    warehouseId: props.warehouseId,
    warehouseCode: row.warehouseCode,
    warehouseName: row.warehouseName,
    returnDate: props.returnDate,
    status: props.status,
    currency: props.currency,
    netAmount: props.netAmount.toStorageString(),
    taxAmount: props.taxAmount.toStorageString(),
    grossAmount: props.grossAmount.toStorageString(),
    note: props.note,
    lines: row.lines.map(({ line, itemSku, itemName, baseUomCode }) => ({
      id: line.id,
      lineNo: line.lineNo,
      goodsReceiptLineId: line.goodsReceiptLineId,
      purchaseOrderLineId: line.purchaseOrderLineId,
      itemId: line.itemId,
      itemSku,
      itemName,
      baseUomCode,
      quantity: line.quantity.toStorageString(),
      unitPrice: line.unitPrice.toStorageString(),
      taxRate: line.taxRate.toStorageString(),
      netAmount: line.netAmount.toStorageString(),
      taxAmount: line.taxAmount.toStorageString(),
      grossAmount: line.grossAmount.toStorageString(),
    })),
    postedAt: props.postedAt?.toISOString() ?? null,
    postedBy: props.postedBy,
    createdAt: props.createdAt.toISOString(),
    createdBy: props.createdBy,
    updatedAt: props.updatedAt.toISOString(),
    version: props.version,
  };
}

function auditSnapshot(purchaseReturn: PurchaseReturn): Record<string, unknown> {
  const props = purchaseReturn.snapshot;
  return {
    docNo: props.docNo,
    goodsReceiptId: props.goodsReceiptId,
    returnDate: props.returnDate,
    status: props.status,
    netAmount: props.netAmount.toStorageString(),
    taxAmount: props.taxAmount.toStorageString(),
    grossAmount: props.grossAmount.toStorageString(),
    lines: props.lines.map((line) => ({
      itemId: line.itemId,
      quantity: line.quantity.toStorageString(),
      unitPrice: line.unitPrice.toStorageString(),
    })),
  };
}

export class CreatePurchaseReturnUseCase {
  constructor(
    private readonly uow: UnitOfWork,
    private readonly returns: PurchaseReturnRepository,
    private readonly receipts: GoodsReceiptRepository,
    private readonly sequences: DocumentSequenceRepository,
    private readonly audit: AuditLogRepository,
    private readonly clock: Clock,
    private readonly ids: IdGenerator,
  ) {}

  async execute(input: CreatePurchaseReturnInput): Promise<Result<PurchaseReturnView>> {
    const now = this.clock.now();
    return this.uow.transaction(async (tx) => {
      const receiptRow = await this.receipts.findById(tx, input.companyId, input.goodsReceiptId);
      if (!receiptRow) {
        return failWith<PurchaseReturnView>(
          'PURCHASING.RECEIPT_NOT_FOUND',
          'Goods receipt not found',
          {
            id: input.goodsReceiptId,
          },
        );
      }
      if (receiptRow.receipt.snapshot.status !== 'posted') {
        return failWith<PurchaseReturnView>(
          'PURCHASING.RECEIPT_NOT_POSTED',
          'Only a posted receipt can be returned',
          { status: receiptRow.receipt.snapshot.status },
        );
      }

      const lines = [];
      for (const line of input.lines) {
        let quantity: Quantity;
        try {
          quantity = Quantity.fromString(line.quantity);
        } catch {
          return failWith<PurchaseReturnView>(
            'PURCHASING.INVALID_QUANTITY',
            'Use a quantity with up to six decimals',
            { value: line.quantity },
          );
        }
        lines.push({ id: this.ids.next(), goodsReceiptLineId: line.goodsReceiptLineId, quantity });
      }

      const docNo = await this.sequences.allocate(tx, {
        companyId: input.companyId,
        docType: 'purchase_return',
        periodKey: periodKeyOf(input.returnDate),
        prefix: 'PR',
        padding: 4,
      });

      const created = PurchaseReturnModel.create({
        id: this.ids.next(),
        companyId: input.companyId,
        docNo: docNo.docNo,
        receipt: receiptRow.receipt,
        returnDate: input.returnDate,
        note: input.note ?? null,
        lines,
        actorId: input.actorId,
        now,
      });
      if (!created.ok) {
        return fail(created.error);
      }
      await this.returns.insert(tx, created.value);
      await this.audit.append(tx, {
        id: this.ids.next(),
        companyId: input.companyId,
        actorId: input.actorId,
        action: 'purchasing.return.created',
        entityType: 'purchase_return',
        entityId: created.value.snapshot.id,
        before: null,
        after: auditSnapshot(created.value),
        ip: input.ip,
        createdAt: now,
      });

      const reloaded = await this.returns.findById(tx, input.companyId, created.value.snapshot.id);
      if (!reloaded) {
        throw new Error('The purchase return disappeared inside its own transaction');
      }
      return ok(toPurchaseReturnView(reloaded));
    });
  }
}

abstract class PurchaseReturnActionUseCase {
  constructor(
    protected readonly uow: UnitOfWork,
    protected readonly returns: PurchaseReturnRepository,
    protected readonly audit: AuditLogRepository,
    protected readonly clock: Clock,
    protected readonly ids: IdGenerator,
  ) {}

  protected abstract readonly action: string;
  protected abstract transition(
    purchaseReturn: PurchaseReturn,
    input: { actorId: string; now: Date },
  ): Result<PurchaseReturn>;

  async execute(
    companyId: string,
    id: string,
    actorId: string,
    ip: string | null,
  ): Promise<Result<PurchaseReturnView>> {
    const now = this.clock.now();
    return this.uow.transaction(async (tx) => {
      const row = await this.returns.findById(tx, companyId, id);
      if (!row) {
        return failWith<PurchaseReturnView>(
          'PURCHASING.RETURN_NOT_FOUND',
          'Purchase return not found',
          {
            id,
          },
        );
      }
      const moved = this.transition(row.purchaseReturn, { actorId, now });
      if (!moved.ok) {
        return fail(moved.error);
      }
      const saved = await this.returns.update(tx, moved.value);
      if (!saved) {
        return failWith<PurchaseReturnView>(
          'PURCHASING.VERSION_CONFLICT',
          'This return was changed by somebody else; reload and try again',
        );
      }
      await this.audit.append(tx, {
        id: this.ids.next(),
        companyId,
        actorId,
        action: this.action,
        entityType: 'purchase_return',
        entityId: id,
        before: { status: row.purchaseReturn.snapshot.status },
        after: { status: moved.value.snapshot.status },
        ip,
        createdAt: now,
      });

      const reloaded = await this.returns.findById(tx, companyId, id);
      if (!reloaded) {
        throw new Error('The purchase return disappeared inside its own transaction');
      }
      return ok(toPurchaseReturnView(reloaded));
    });
  }
}

export class SubmitPurchaseReturnUseCase extends PurchaseReturnActionUseCase {
  protected readonly action = 'purchasing.return.submitted';
  protected transition(purchaseReturn: PurchaseReturn, input: { actorId: string; now: Date }) {
    return purchaseReturn.submit(input);
  }
}

export class ApprovePurchaseReturnUseCase extends PurchaseReturnActionUseCase {
  protected readonly action = 'purchasing.return.approved';
  protected transition(purchaseReturn: PurchaseReturn, input: { actorId: string; now: Date }) {
    return purchaseReturn.approve(input);
  }
}

export class CancelPurchaseReturnUseCase extends PurchaseReturnActionUseCase {
  protected readonly action = 'purchasing.return.cancelled';
  protected transition(purchaseReturn: PurchaseReturn, input: { actorId: string; now: Date }) {
    return purchaseReturn.cancel(input);
  }
}

export interface PostPurchaseReturnInput {
  readonly companyId: string;
  readonly id: string;
  readonly actorId: string;
  readonly ip: string | null;
}

/**
 * Posts a return: stock out at the receipt's cost, the accrual taken back out,
 * and the receipt's returnable quantity reduced — in one transaction.
 */
export class PostPurchaseReturnUseCase {
  constructor(
    private readonly uow: UnitOfWork,
    private readonly returns: PurchaseReturnRepository,
    private readonly receipts: GoodsReceiptRepository,
    private readonly inventory: InventoryRepository,
    private readonly posting: PostingService,
    private readonly audit: AuditLogRepository,
    private readonly clock: Clock,
    private readonly ids: IdGenerator,
  ) {}

  async execute(input: PostPurchaseReturnInput): Promise<Result<PurchaseReturnView>> {
    const now = this.clock.now();
    return this.uow.transaction(async (tx) => {
      const row = await this.returns.findById(tx, input.companyId, input.id);
      if (!row) {
        return failWith<PurchaseReturnView>(
          'PURCHASING.RETURN_NOT_FOUND',
          'Purchase return not found',
          {
            id: input.id,
          },
        );
      }
      const purchaseReturn = row.purchaseReturn;
      const props = purchaseReturn.snapshot;
      if (props.status !== 'approved') {
        return failWith<PurchaseReturnView>(
          'PURCHASING.INVALID_STATE',
          'Only an approved return can be posted',
          { status: props.status },
        );
      }

      const receipt = await this.receipts.lockById(tx, input.companyId, props.goodsReceiptId);
      if (!receipt) {
        return failWith<PurchaseReturnView>(
          'PURCHASING.RECEIPT_NOT_FOUND',
          'Goods receipt not found',
          { id: props.goodsReceiptId },
        );
      }
      const recorded = receipt.recordReturn(
        props.lines.map((line) => ({
          lineId: line.goodsReceiptLineId,
          quantity: line.quantity,
        })),
        { actorId: input.actorId, now },
      );
      if (!recorded.ok) {
        return fail(recorded.error);
      }

      const balances = await lockBalances(tx, this.inventory, {
        companyId: input.companyId,
        currency: props.currency,
        actorId: input.actorId,
        now,
        keys: props.lines.map((line) => ({ warehouseId: props.warehouseId, itemId: line.itemId })),
        ids: this.ids,
      });

      for (const line of props.lines) {
        const key = balanceKey(props.warehouseId, line.itemId);
        const balance = balances.get(key);
        if (!balance) {
          throw new Error('A locked balance disappeared inside its own transaction');
        }
        const posted = await persistMovement(tx, this.inventory, balance, {
          kind: 'issue',
          quantity: line.quantity,
          costOverride: line.unitPrice,
          movementDate: props.returnDate,
          sourceType: 'purchase_receipt',
          sourceId: props.id,
          sourceLineNo: line.lineNo,
          reason: `Purchase return ${props.docNo}`,
          transactionId: this.ids.next(),
          actorId: input.actorId,
          now,
        });
        if (!posted.ok) {
          return fail(posted.error);
        }
        balances.set(key, posted.value.balance);
      }

      const savedReceipt = await this.receipts.updateReturned(tx, recorded.value);
      if (!savedReceipt) {
        return failWith<PurchaseReturnView>(
          'PURCHASING.VERSION_CONFLICT',
          'This receipt was changed by somebody else; reload and try again',
        );
      }

      const entry = await this.posting.post(tx, {
        companyId: input.companyId,
        entryDate: props.returnDate,
        memo: `Purchase return ${props.docNo}`,
        sourceType: 'purchase_return',
        sourceId: props.id,
        sourceEvent: 'posted',
        event: {
          type: 'purchaseReturn',
          net: props.netAmount,
          tax: props.taxAmount,
          partyId: props.supplierPartyId,
        },
        actorId: input.actorId,
        ip: input.ip,
      });
      if (!entry.ok) {
        return fail(entry.error);
      }

      const moved = purchaseReturn.post({ actorId: input.actorId, now });
      if (!moved.ok) {
        return fail(moved.error);
      }
      const saved = await this.returns.update(tx, moved.value);
      if (!saved) {
        return failWith<PurchaseReturnView>(
          'PURCHASING.VERSION_CONFLICT',
          'This return was changed by somebody else; reload and try again',
        );
      }

      await this.audit.append(tx, {
        id: this.ids.next(),
        companyId: input.companyId,
        actorId: input.actorId,
        action: 'purchasing.return.posted',
        entityType: 'purchase_return',
        entityId: props.id,
        before: { status: props.status },
        after: {
          status: 'posted',
          journalEntryId: entry.value.entry?.id ?? null,
          docNo: props.docNo,
          goodsReceiptId: props.goodsReceiptId,
        },
        ip: input.ip,
        createdAt: now,
      });

      const reloaded = await this.returns.findById(tx, input.companyId, props.id);
      if (!reloaded) {
        throw new Error('The purchase return disappeared inside its own transaction');
      }
      return ok(toPurchaseReturnView(reloaded));
    });
  }
}

export class ListPurchaseReturnsUseCase {
  constructor(
    private readonly uow: UnitOfWork,
    private readonly returns: PurchaseReturnRepository,
  ) {}

  async execute(companyId: string, query: ListPurchaseReturnsQuery): Promise<PurchaseReturnView[]> {
    const rows = await this.uow.transaction((tx) =>
      this.returns.list(tx, companyId, {
        status: query.status,
        goodsReceiptId: query.goodsReceiptId,
        supplierPartyId: query.supplierPartyId,
        limit: query.limit,
      }),
    );
    return rows.map(toPurchaseReturnView);
  }
}

export class GetPurchaseReturnUseCase {
  constructor(
    private readonly uow: UnitOfWork,
    private readonly returns: PurchaseReturnRepository,
  ) {}

  async execute(companyId: string, id: string): Promise<Result<PurchaseReturnView>> {
    return this.uow.transaction(async (tx) => {
      const row = await this.returns.findById(tx, companyId, id);
      if (!row) {
        return failWith<PurchaseReturnView>(
          'PURCHASING.RETURN_NOT_FOUND',
          'Purchase return not found',
          {
            id,
          },
        );
      }
      return ok(toPurchaseReturnView(row));
    });
  }
}

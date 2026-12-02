import type {
  CreateGoodsReceiptRequest,
  GoodsReceiptView,
  ListGoodsReceiptsQuery,
} from '@wistally/contracts';
import type {
  AuditLogRepository,
  CompanyRepository,
  DocumentSequenceRepository,
  GoodsReceipt,
  GoodsReceiptListRow,
  GoodsReceiptRepository,
  InventoryRepository,
  PurchaseOrderRepository,
} from '@wistally/domain';
import { GoodsReceipt as GoodsReceiptModel } from '@wistally/domain';
import type { Clock, IdGenerator, Result, Tx, UnitOfWork } from '@wistally/kernel';
import { Quantity, businessDate, fail, failWith, ok } from '@wistally/kernel';

import { periodKeyOf } from '../accounting/journals.js';
import type { PostingService } from '../accounting/posting.js';
import type { JournalReverser } from '../accounting/reversal-service.js';
import { balanceKey, lockBalances, persistMovement } from '../inventory/posting.js';
import type { PurchaseOrderCommand } from './orders.js';

export interface CreateGoodsReceiptInput extends CreateGoodsReceiptRequest, PurchaseOrderCommand {}

export function toGoodsReceiptView(row: GoodsReceiptListRow): GoodsReceiptView {
  const props = row.receipt.snapshot;
  return {
    id: props.id,
    docNo: props.docNo,
    purchaseOrderId: props.purchaseOrderId,
    purchaseOrderDocNo: row.orderDocNo,
    supplierPartyId: props.supplierPartyId,
    supplierCode: row.supplierCode,
    supplierName: row.supplierName,
    warehouseId: props.warehouseId,
    warehouseCode: row.warehouseCode,
    warehouseName: row.warehouseName,
    receiptDate: props.receiptDate,
    status: props.status,
    currency: props.currency,
    netAmount: props.netAmount.toStorageString(),
    taxAmount: props.taxAmount.toStorageString(),
    grossAmount: props.grossAmount.toStorageString(),
    note: props.note,
    lines: row.lines.map(({ line, itemSku, itemName, baseUomCode }) => ({
      id: line.id,
      lineNo: line.lineNo,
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
      invoicedQuantity: line.invoicedQuantity.toStorageString(),
      remainingToInvoice: row.receipt.outstandingToInvoice(line).toStorageString(),
      returnedQuantity: line.returnedQuantity.toStorageString(),
      remainingToReturn: row.receipt.outstandingToReturn(line).toStorageString(),
    })),
    postedAt: props.postedAt?.toISOString() ?? null,
    postedBy: props.postedBy,
    reversalOfId: props.reversalOfId,
    reversalOfDocNo: row.reversalOfDocNo,
    createdAt: props.createdAt.toISOString(),
    createdBy: props.createdBy,
    updatedAt: props.updatedAt.toISOString(),
    version: props.version,
  };
}

function auditSnapshot(receipt: GoodsReceipt): Record<string, unknown> {
  const props = receipt.snapshot;
  return {
    docNo: props.docNo,
    purchaseOrderId: props.purchaseOrderId,
    warehouseId: props.warehouseId,
    receiptDate: props.receiptDate,
    status: props.status,
    netAmount: props.netAmount.toStorageString(),
    taxAmount: props.taxAmount.toStorageString(),
    grossAmount: props.grossAmount.toStorageString(),
    lines: props.lines.map((line) => ({
      itemId: line.itemId,
      purchaseOrderLineId: line.purchaseOrderLineId,
      quantity: line.quantity.toStorageString(),
      unitPrice: line.unitPrice.toStorageString(),
    })),
  };
}

export class CreateGoodsReceiptUseCase {
  constructor(
    private readonly uow: UnitOfWork,
    private readonly receipts: GoodsReceiptRepository,
    private readonly orders: PurchaseOrderRepository,
    private readonly sequences: DocumentSequenceRepository,
    private readonly audit: AuditLogRepository,
    private readonly clock: Clock,
    private readonly ids: IdGenerator,
  ) {}

  async execute(input: CreateGoodsReceiptInput): Promise<Result<GoodsReceiptView>> {
    const now = this.clock.now();
    return this.uow.transaction(async (tx) => {
      const orderRow = await this.orders.findById(tx, input.companyId, input.purchaseOrderId);
      if (!orderRow) {
        return failWith<GoodsReceiptView>(
          'PURCHASING.ORDER_NOT_FOUND',
          'Purchase order not found',
          {
            id: input.purchaseOrderId,
          },
        );
      }

      const lines = [];
      for (const line of input.lines) {
        let quantity: Quantity;
        try {
          quantity = Quantity.fromString(line.quantity);
        } catch {
          return failWith<GoodsReceiptView>(
            'PURCHASING.INVALID_QUANTITY',
            'Use a quantity with up to six decimals',
            { value: line.quantity },
          );
        }
        lines.push({
          id: this.ids.next(),
          purchaseOrderLineId: line.purchaseOrderLineId,
          quantity,
        });
      }

      const docNo = await this.sequences.allocate(tx, {
        companyId: input.companyId,
        docType: 'goods_receipt',
        periodKey: periodKeyOf(input.receiptDate),
        prefix: 'GR',
        padding: 4,
      });

      const created = GoodsReceiptModel.create({
        id: this.ids.next(),
        companyId: input.companyId,
        docNo: docNo.docNo,
        order: orderRow.order,
        receiptDate: input.receiptDate,
        note: input.note ?? null,
        lines,
        actorId: input.actorId,
        now,
      });
      if (!created.ok) {
        return fail(created.error);
      }
      await this.receipts.insert(tx, created.value);
      await this.audit.append(tx, {
        id: this.ids.next(),
        companyId: input.companyId,
        actorId: input.actorId,
        action: 'purchasing.receipt.created',
        entityType: 'goods_receipt',
        entityId: created.value.snapshot.id,
        before: null,
        after: auditSnapshot(created.value),
        ip: input.ip,
        createdAt: now,
      });

      const reloaded = await this.receipts.findById(tx, input.companyId, created.value.snapshot.id);
      if (!reloaded) {
        throw new Error('The goods receipt disappeared inside its own transaction');
      }
      return ok(toGoodsReceiptView(reloaded));
    });
  }
}

abstract class GoodsReceiptActionUseCase {
  constructor(
    protected readonly uow: UnitOfWork,
    protected readonly receipts: GoodsReceiptRepository,
    protected readonly audit: AuditLogRepository,
    protected readonly clock: Clock,
    protected readonly ids: IdGenerator,
  ) {}

  protected abstract readonly action: string;
  protected abstract transition(
    receipt: GoodsReceipt,
    input: { actorId: string; now: Date },
  ): Result<GoodsReceipt>;

  async execute(
    companyId: string,
    id: string,
    actorId: string,
    ip: string | null,
  ): Promise<Result<GoodsReceiptView>> {
    const now = this.clock.now();
    return this.uow.transaction(async (tx) => {
      const row = await this.receipts.findById(tx, companyId, id);
      if (!row) {
        return failWith<GoodsReceiptView>(
          'PURCHASING.RECEIPT_NOT_FOUND',
          'Goods receipt not found',
          {
            id,
          },
        );
      }
      const moved = this.transition(row.receipt, { actorId, now });
      if (!moved.ok) {
        return fail(moved.error);
      }
      const saved = await this.receipts.update(tx, moved.value);
      if (!saved) {
        return failWith<GoodsReceiptView>(
          'PURCHASING.VERSION_CONFLICT',
          'This receipt was changed by somebody else; reload and try again',
        );
      }
      await this.audit.append(tx, {
        id: this.ids.next(),
        companyId,
        actorId,
        action: this.action,
        entityType: 'goods_receipt',
        entityId: id,
        before: { status: row.receipt.snapshot.status },
        after: { status: moved.value.snapshot.status },
        ip,
        createdAt: now,
      });

      const reloaded = await this.receipts.findById(tx, companyId, id);
      if (!reloaded) {
        throw new Error('The goods receipt disappeared inside its own transaction');
      }
      return ok(toGoodsReceiptView(reloaded));
    });
  }
}

export class SubmitGoodsReceiptUseCase extends GoodsReceiptActionUseCase {
  protected readonly action = 'purchasing.receipt.submitted';
  protected transition(receipt: GoodsReceipt, input: { actorId: string; now: Date }) {
    return receipt.submit(input);
  }
}

export class ApproveGoodsReceiptUseCase extends GoodsReceiptActionUseCase {
  protected readonly action = 'purchasing.receipt.approved';
  protected transition(receipt: GoodsReceipt, input: { actorId: string; now: Date }) {
    return receipt.approve(input);
  }
}

export class CancelGoodsReceiptUseCase extends GoodsReceiptActionUseCase {
  protected readonly action = 'purchasing.receipt.cancelled';
  protected transition(receipt: GoodsReceipt, input: { actorId: string; now: Date }) {
    return receipt.cancel(input);
  }
}

export interface PostGoodsReceiptInput {
  readonly companyId: string;
  readonly id: string;
  readonly actorId: string;
  readonly ip: string | null;
}

/**
 * Posts a receipt: stock in, the order's received quantity, and the accrual
 * journal entry, all in one transaction.
 *
 * The order row is locked before the balances are touched, and the over-receipt
 * check runs again under that lock. A draft receipt may have been created when
 * there was still room; by the time it posts, another receipt may have taken
 * it. Failing here leaves nothing behind — `docs/03 §2` forbids a receipt that
 * moved stock without its ledger entry, or the other way round.
 */
export class PostGoodsReceiptUseCase {
  constructor(
    private readonly uow: UnitOfWork,
    private readonly receipts: GoodsReceiptRepository,
    private readonly orders: PurchaseOrderRepository,
    private readonly inventory: InventoryRepository,
    private readonly posting: PostingService,
    private readonly reverser: JournalReverser,
    private readonly companies: CompanyRepository,
    private readonly audit: AuditLogRepository,
    private readonly clock: Clock,
    private readonly ids: IdGenerator,
  ) {}

  async execute(input: PostGoodsReceiptInput): Promise<Result<GoodsReceiptView>> {
    const now = this.clock.now();
    return this.uow.transaction(async (tx) => {
      const row = await this.receipts.findById(tx, input.companyId, input.id);
      if (!row) {
        return failWith<GoodsReceiptView>(
          'PURCHASING.RECEIPT_NOT_FOUND',
          'Goods receipt not found',
          {
            id: input.id,
          },
        );
      }
      const receipt = row.receipt;
      const props = receipt.snapshot;
      if (props.status !== 'approved') {
        return failWith<GoodsReceiptView>(
          'PURCHASING.INVALID_STATE',
          'Only an approved receipt can be posted',
          { status: props.status },
        );
      }

      if (props.reversalOfId !== null) {
        return this.postReversal(tx, receipt, input);
      }

      const order = await this.orders.lockById(tx, input.companyId, props.purchaseOrderId);
      if (!order) {
        return failWith<GoodsReceiptView>(
          'PURCHASING.ORDER_NOT_FOUND',
          'Purchase order not found',
          {
            id: props.purchaseOrderId,
          },
        );
      }
      const received = order.recordReceipt(
        props.lines.map((line) => ({
          lineId: line.purchaseOrderLineId,
          quantity: line.quantity,
        })),
        { actorId: input.actorId, now },
      );
      if (!received.ok) {
        return fail(received.error);
      }

      const balances = await lockBalances(tx, this.inventory, {
        companyId: input.companyId,
        currency: props.currency,
        actorId: input.actorId,
        now,
        keys: props.lines.map((line) => ({
          warehouseId: props.warehouseId,
          itemId: line.itemId,
        })),
        ids: this.ids,
      });

      for (const line of props.lines) {
        const key = balanceKey(props.warehouseId, line.itemId);
        const balance = balances.get(key);
        if (!balance) {
          throw new Error('A locked balance disappeared inside its own transaction');
        }
        const posted = await persistMovement(tx, this.inventory, balance, {
          kind: 'receipt',
          quantity: line.quantity,
          unitCost: line.unitPrice,
          movementDate: props.receiptDate,
          sourceType: 'purchase_receipt',
          sourceId: props.id,
          sourceLineNo: line.lineNo,
          reason: `Goods receipt ${props.docNo}`,
          transactionId: this.ids.next(),
          actorId: input.actorId,
          now,
        });
        if (!posted.ok) {
          return fail(posted.error);
        }
        balances.set(key, posted.value.balance);
      }

      const orderSaved = await this.orders.update(tx, received.value);
      if (!orderSaved) {
        return failWith<GoodsReceiptView>(
          'PURCHASING.VERSION_CONFLICT',
          'This order was changed by somebody else; reload and try again',
        );
      }

      const entry = await this.posting.post(tx, {
        companyId: input.companyId,
        entryDate: props.receiptDate,
        memo: `Goods receipt ${props.docNo}`,
        sourceType: 'goods_receipt',
        sourceId: props.id,
        sourceEvent: 'posted',
        event: {
          type: 'goodsReceipt',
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

      const moved = receipt.post({ actorId: input.actorId, now });
      if (!moved.ok) {
        return fail(moved.error);
      }
      const saved = await this.receipts.update(tx, moved.value);
      if (!saved) {
        return failWith<GoodsReceiptView>(
          'PURCHASING.VERSION_CONFLICT',
          'This receipt was changed by somebody else; reload and try again',
        );
      }

      await this.audit.append(tx, {
        id: this.ids.next(),
        companyId: input.companyId,
        actorId: input.actorId,
        action: 'purchasing.receipt.posted',
        entityType: 'goods_receipt',
        entityId: props.id,
        before: { status: props.status },
        after: {
          status: 'posted',
          journalEntryId: entry.value.entry?.id ?? null,
          docNo: props.docNo,
        },
        ip: input.ip,
        createdAt: now,
      });

      const reloaded = await this.receipts.findById(tx, input.companyId, props.id);
      if (!reloaded) {
        throw new Error('The goods receipt disappeared inside its own transaction');
      }
      return ok(toGoodsReceiptView(reloaded));
    });
  }

  /**
   * Posts the document that reverses a receipt.
   *
   * Stock goes out at the original receipt's cost (`docs/03 §8` rule 5), the
   * order's received quantity comes back down, and the accrual entry is
   * reversed in the currently open period. A receipt whose goods have been
   * invoiced cannot be reversed until those invoices are.
   */
  private async postReversal(
    tx: Tx,
    reversal: GoodsReceipt,
    input: PostGoodsReceiptInput,
  ): Promise<Result<GoodsReceiptView>> {
    const now = this.clock.now();
    const props = reversal.snapshot;
    const originalId = props.reversalOfId as string;

    const originalRow = await this.receipts.findById(tx, input.companyId, originalId);
    if (!originalRow) {
      return failWith<GoodsReceiptView>(
        'PURCHASING.RECEIPT_NOT_FOUND',
        'The receipt this document reverses no longer exists',
        { id: originalId },
      );
    }
    const original = originalRow.receipt;
    if (original.snapshot.status !== 'posted') {
      return failWith<GoodsReceiptView>(
        'PURCHASING.INVALID_STATE',
        'Only a posted receipt can be reversed',
        { status: original.snapshot.status },
      );
    }
    const invoiced = original.snapshot.lines.filter((line) => !line.invoicedQuantity.isZero());
    if (invoiced.length > 0) {
      return failWith<GoodsReceiptView>(
        'PURCHASING.RECEIPT_INVOICED',
        'Reverse the invoices against this receipt first',
        { docNo: original.snapshot.docNo },
      );
    }

    const order = await this.orders.lockById(
      tx,
      input.companyId,
      original.snapshot.purchaseOrderId,
    );
    if (!order) {
      return failWith<GoodsReceiptView>('PURCHASING.ORDER_NOT_FOUND', 'Purchase order not found', {
        id: original.snapshot.purchaseOrderId,
      });
    }
    const released = order.releaseReceipt(
      original.snapshot.lines.map((line) => ({
        lineId: line.purchaseOrderLineId,
        quantity: line.quantity,
      })),
      { actorId: input.actorId, now },
    );
    if (!released.ok) {
      return fail(released.error);
    }
    const orderSaved = await this.orders.update(tx, released.value);
    if (!orderSaved) {
      return failWith<GoodsReceiptView>(
        'PURCHASING.VERSION_CONFLICT',
        'This order was changed by somebody else; reload and try again',
      );
    }

    const balances = await lockBalances(tx, this.inventory, {
      companyId: input.companyId,
      currency: original.snapshot.currency,
      actorId: input.actorId,
      now,
      keys: original.snapshot.lines.map((line) => ({
        warehouseId: original.snapshot.warehouseId,
        itemId: line.itemId,
      })),
      ids: this.ids,
    });

    for (const line of original.snapshot.lines) {
      const key = balanceKey(original.snapshot.warehouseId, line.itemId);
      const balance = balances.get(key);
      if (!balance) {
        throw new Error('A locked balance disappeared inside its own transaction');
      }
      const posted = await persistMovement(tx, this.inventory, balance, {
        kind: 'issue',
        quantity: line.quantity,
        costOverride: line.unitPrice,
        movementDate: props.receiptDate,
        sourceType: 'purchase_receipt',
        sourceId: props.id,
        sourceLineNo: line.lineNo,
        reason: `Reversal of ${original.snapshot.docNo}`,
        transactionId: this.ids.next(),
        actorId: input.actorId,
        now,
      });
      if (!posted.ok) {
        return fail(posted.error);
      }
      balances.set(key, posted.value.balance);
    }

    const company = await this.companies.findById(tx, input.companyId);
    if (!company) {
      return failWith<GoodsReceiptView>('ORG.COMPANY_NOT_FOUND', 'Company not found');
    }
    const entry = await this.reverser.reverseBySource(tx, {
      companyId: input.companyId,
      sourceType: 'goods_receipt',
      sourceId: original.snapshot.id,
      sourceEvent: 'posted',
      entryDate: businessDate(now, company.timezone),
      reason: props.note ?? `Reversal of ${original.snapshot.docNo}`,
      actorId: input.actorId,
      ip: input.ip,
      now,
    });
    if (!entry.ok) {
      return fail(entry.error);
    }

    const marked = original.markReversed({ actorId: input.actorId, now });
    if (!marked.ok) {
      return fail(marked.error);
    }
    const originalSaved = await this.receipts.update(tx, marked.value);
    if (!originalSaved) {
      return failWith<GoodsReceiptView>(
        'PURCHASING.VERSION_CONFLICT',
        'This receipt was changed by somebody else; reload and try again',
      );
    }

    const moved = reversal.post({ actorId: input.actorId, now });
    if (!moved.ok) {
      return fail(moved.error);
    }
    const saved = await this.receipts.update(tx, moved.value);
    if (!saved) {
      return failWith<GoodsReceiptView>(
        'PURCHASING.VERSION_CONFLICT',
        'This receipt was changed by somebody else; reload and try again',
      );
    }

    await this.audit.append(tx, {
      id: this.ids.next(),
      companyId: input.companyId,
      actorId: input.actorId,
      action: 'purchasing.receipt.reversed',
      entityType: 'goods_receipt',
      entityId: original.snapshot.id,
      before: { status: 'posted' },
      after: {
        status: 'reversed',
        reversalId: props.id,
        reversalDocNo: props.docNo,
        journalEntryId: entry.value,
      },
      ip: input.ip,
      createdAt: now,
    });

    const reloaded = await this.receipts.findById(tx, input.companyId, props.id);
    if (!reloaded) {
      throw new Error('The goods receipt disappeared inside its own transaction');
    }
    return ok(toGoodsReceiptView(reloaded));
  }
}

export interface ReverseGoodsReceiptInput {
  readonly companyId: string;
  readonly id: string;
  readonly actorId: string;
  readonly ip: string | null;
  readonly reason?: string | undefined;
  /** Business date for the reversal document; defaults to today. */
  readonly date?: string | undefined;
}

/**
 * Opens the reversing document for a posted receipt.
 *
 * The reversal is a document of its own: it is submitted, approved and posted
 * like any other, and only the posting touches stock and the ledger.
 */
export class ReverseGoodsReceiptUseCase {
  constructor(
    private readonly uow: UnitOfWork,
    private readonly receipts: GoodsReceiptRepository,
    private readonly companies: CompanyRepository,
    private readonly sequences: DocumentSequenceRepository,
    private readonly audit: AuditLogRepository,
    private readonly clock: Clock,
    private readonly ids: IdGenerator,
  ) {}

  async execute(input: ReverseGoodsReceiptInput): Promise<Result<GoodsReceiptView>> {
    const now = this.clock.now();
    return this.uow.transaction(async (tx) => {
      const row = await this.receipts.findById(tx, input.companyId, input.id);
      if (!row) {
        return failWith<GoodsReceiptView>(
          'PURCHASING.RECEIPT_NOT_FOUND',
          'Goods receipt not found',
          {
            id: input.id,
          },
        );
      }
      if (row.receipt.snapshot.status !== 'posted') {
        return failWith<GoodsReceiptView>(
          'PURCHASING.RECEIPT_NOT_POSTED',
          'Only a posted receipt can be reversed',
          { status: row.receipt.snapshot.status },
        );
      }
      const invoiced = row.receipt.snapshot.lines.filter((line) => !line.invoicedQuantity.isZero());
      if (invoiced.length > 0) {
        return failWith<GoodsReceiptView>(
          'PURCHASING.RECEIPT_INVOICED',
          'Reverse the invoices against this receipt first',
          { docNo: row.receipt.snapshot.docNo },
        );
      }
      const company = await this.companies.findById(tx, input.companyId);
      if (!company) {
        return failWith<GoodsReceiptView>('ORG.COMPANY_NOT_FOUND', 'Company not found');
      }
      const reversalDate = input.date ?? businessDate(now, company.timezone);

      const docNo = await this.sequences.allocate(tx, {
        companyId: input.companyId,
        docType: 'goods_receipt',
        periodKey: periodKeyOf(reversalDate),
        prefix: 'GR',
        padding: 4,
      });

      const created = GoodsReceiptModel.createReversal(row.receipt, {
        id: this.ids.next(),
        docNo: docNo.docNo,
        receiptDate: reversalDate,
        note: input.reason?.trim() || `Reversal of ${row.receipt.snapshot.docNo}`,
        lineIds: row.receipt.snapshot.lines.map(() => this.ids.next()),
        actorId: input.actorId,
        now,
      });
      if (!created.ok) {
        return fail(created.error);
      }
      await this.receipts.insert(tx, created.value);
      await this.audit.append(tx, {
        id: this.ids.next(),
        companyId: input.companyId,
        actorId: input.actorId,
        action: 'purchasing.receipt.reversal_created',
        entityType: 'goods_receipt',
        entityId: created.value.snapshot.id,
        before: null,
        after: {
          docNo: created.value.snapshot.docNo,
          reversalOfId: row.receipt.snapshot.id,
          reversalOfDocNo: row.receipt.snapshot.docNo,
        },
        ip: input.ip,
        createdAt: now,
      });

      const reloaded = await this.receipts.findById(tx, input.companyId, created.value.snapshot.id);
      if (!reloaded) {
        throw new Error('The reversal disappeared inside its own transaction');
      }
      return ok(toGoodsReceiptView(reloaded));
    });
  }
}

export class ListGoodsReceiptsUseCase {
  constructor(
    private readonly uow: UnitOfWork,
    private readonly receipts: GoodsReceiptRepository,
  ) {}

  async execute(companyId: string, query: ListGoodsReceiptsQuery): Promise<GoodsReceiptView[]> {
    const rows = await this.uow.transaction((tx) =>
      this.receipts.list(tx, companyId, {
        status: query.status,
        purchaseOrderId: query.purchaseOrderId,
        limit: query.limit,
      }),
    );
    return rows.map(toGoodsReceiptView);
  }
}

export class GetGoodsReceiptUseCase {
  constructor(
    private readonly uow: UnitOfWork,
    private readonly receipts: GoodsReceiptRepository,
  ) {}

  async execute(companyId: string, id: string): Promise<Result<GoodsReceiptView>> {
    return this.uow.transaction(async (tx) => {
      const row = await this.receipts.findById(tx, companyId, id);
      if (!row) {
        return failWith<GoodsReceiptView>(
          'PURCHASING.RECEIPT_NOT_FOUND',
          'Goods receipt not found',
          {
            id,
          },
        );
      }
      return ok(toGoodsReceiptView(row));
    });
  }
}

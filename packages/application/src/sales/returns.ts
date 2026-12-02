import type {
  CreateSalesReturnRequest,
  ListSalesReturnsQuery,
  SalesReturnView,
} from '@wistally/contracts';
import type {
  AuditLogRepository,
  DeliveryRepository,
  DocumentSequenceRepository,
  InventoryRepository,
  SalesReturn,
  SalesReturnListRow,
  SalesReturnRepository,
} from '@wistally/domain';
import { SalesReturn as SalesReturnModel } from '@wistally/domain';
import type { Clock, IdGenerator, Result, UnitOfWork } from '@wistally/kernel';
import { Money, Quantity, fail, failWith, ok } from '@wistally/kernel';

import { periodKeyOf } from '../accounting/journals.js';
import type { PostingService } from '../accounting/posting.js';
import { balanceKey, lockBalances, persistMovement } from '../inventory/posting.js';
import type { SalesOrderCommand } from './orders.js';

export interface CreateSalesReturnInput extends CreateSalesReturnRequest, SalesOrderCommand {}

export function toSalesReturnView(row: SalesReturnListRow): SalesReturnView {
  const props = row.salesReturn.snapshot;
  return {
    id: props.id,
    docNo: props.docNo,
    deliveryId: props.deliveryId,
    deliveryDocNo: row.deliveryDocNo,
    salesOrderId: props.salesOrderId,
    orderDocNo: row.orderDocNo,
    customerPartyId: props.customerPartyId,
    customerCode: row.customerCode,
    customerName: row.customerName,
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
      deliveryLineId: line.deliveryLineId,
      salesOrderLineId: line.salesOrderLineId,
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

function auditSnapshot(salesReturn: SalesReturn): Record<string, unknown> {
  const props = salesReturn.snapshot;
  return {
    docNo: props.docNo,
    deliveryId: props.deliveryId,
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

export class CreateSalesReturnUseCase {
  constructor(
    private readonly uow: UnitOfWork,
    private readonly returns: SalesReturnRepository,
    private readonly deliveries: DeliveryRepository,
    private readonly sequences: DocumentSequenceRepository,
    private readonly audit: AuditLogRepository,
    private readonly clock: Clock,
    private readonly ids: IdGenerator,
  ) {}

  async execute(input: CreateSalesReturnInput): Promise<Result<SalesReturnView>> {
    const now = this.clock.now();
    return this.uow.transaction(async (tx) => {
      const deliveryRow = await this.deliveries.findById(tx, input.companyId, input.deliveryId);
      if (!deliveryRow) {
        return failWith<SalesReturnView>('SALES.DELIVERY_NOT_FOUND', 'Delivery not found', {
          id: input.deliveryId,
        });
      }
      if (deliveryRow.delivery.snapshot.status !== 'posted') {
        return failWith<SalesReturnView>(
          'SALES.DELIVERY_NOT_POSTED',
          'Only a posted delivery can be returned',
          { status: deliveryRow.delivery.snapshot.status },
        );
      }

      const lines = [];
      for (const line of input.lines) {
        let quantity: Quantity;
        try {
          quantity = Quantity.fromString(line.quantity);
        } catch {
          return failWith<SalesReturnView>(
            'SALES.INVALID_QUANTITY',
            'Use a quantity with up to six decimals',
            { value: line.quantity },
          );
        }
        lines.push({ id: this.ids.next(), deliveryLineId: line.deliveryLineId, quantity });
      }

      const docNo = await this.sequences.allocate(tx, {
        companyId: input.companyId,
        docType: 'sales_return',
        periodKey: periodKeyOf(input.returnDate),
        prefix: 'SR',
        padding: 4,
      });

      const created = SalesReturnModel.create({
        id: this.ids.next(),
        companyId: input.companyId,
        docNo: docNo.docNo,
        delivery: deliveryRow.delivery,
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
        action: 'sales.return.created',
        entityType: 'sales_return',
        entityId: created.value.snapshot.id,
        before: null,
        after: auditSnapshot(created.value),
        ip: input.ip,
        createdAt: now,
      });

      const reloaded = await this.returns.findById(tx, input.companyId, created.value.snapshot.id);
      if (!reloaded) {
        throw new Error('The sales return disappeared inside its own transaction');
      }
      return ok(toSalesReturnView(reloaded));
    });
  }
}

abstract class SalesReturnActionUseCase {
  constructor(
    protected readonly uow: UnitOfWork,
    protected readonly returns: SalesReturnRepository,
    protected readonly audit: AuditLogRepository,
    protected readonly clock: Clock,
    protected readonly ids: IdGenerator,
  ) {}

  protected abstract readonly action: string;
  protected abstract transition(
    salesReturn: SalesReturn,
    input: { actorId: string; now: Date },
  ): Result<SalesReturn>;

  async execute(
    companyId: string,
    id: string,
    actorId: string,
    ip: string | null,
  ): Promise<Result<SalesReturnView>> {
    const now = this.clock.now();
    return this.uow.transaction(async (tx) => {
      const row = await this.returns.findById(tx, companyId, id);
      if (!row) {
        return failWith<SalesReturnView>('SALES.RETURN_NOT_FOUND', 'Sales return not found', {
          id,
        });
      }
      const moved = this.transition(row.salesReturn, { actorId, now });
      if (!moved.ok) {
        return fail(moved.error);
      }
      const saved = await this.returns.update(tx, moved.value);
      if (!saved) {
        return failWith<SalesReturnView>(
          'SALES.VERSION_CONFLICT',
          'This return was changed by somebody else; reload and try again',
        );
      }
      await this.audit.append(tx, {
        id: this.ids.next(),
        companyId,
        actorId,
        action: this.action,
        entityType: 'sales_return',
        entityId: id,
        before: { status: row.salesReturn.snapshot.status },
        after: { status: moved.value.snapshot.status },
        ip,
        createdAt: now,
      });

      const reloaded = await this.returns.findById(tx, companyId, id);
      if (!reloaded) {
        throw new Error('The sales return disappeared inside its own transaction');
      }
      return ok(toSalesReturnView(reloaded));
    });
  }
}

export class SubmitSalesReturnUseCase extends SalesReturnActionUseCase {
  protected readonly action = 'sales.return.submitted';
  protected transition(salesReturn: SalesReturn, input: { actorId: string; now: Date }) {
    return salesReturn.submit(input);
  }
}

export class ApproveSalesReturnUseCase extends SalesReturnActionUseCase {
  protected readonly action = 'sales.return.approved';
  protected transition(salesReturn: SalesReturn, input: { actorId: string; now: Date }) {
    return salesReturn.approve(input);
  }
}

export class CancelSalesReturnUseCase extends SalesReturnActionUseCase {
  protected readonly action = 'sales.return.cancelled';
  protected transition(salesReturn: SalesReturn, input: { actorId: string; now: Date }) {
    return salesReturn.cancel(input);
  }
}

export interface PostSalesReturnInput {
  readonly companyId: string;
  readonly id: string;
  readonly actorId: string;
  readonly ip: string | null;
}

/**
 * Posts a return: the goods come back into stock at the cost the delivery
 * issued them at, the delivery's returned quantity goes up, and revenue, output
 * tax and the receivable are reversed — in one transaction.
 *
 * The delivery row is locked first and the returnable check runs again under
 * that lock, so two returns against one delivery cannot both pass.
 */
export class PostSalesReturnUseCase {
  constructor(
    private readonly uow: UnitOfWork,
    private readonly returns: SalesReturnRepository,
    private readonly deliveries: DeliveryRepository,
    private readonly inventory: InventoryRepository,
    private readonly posting: PostingService,
    private readonly audit: AuditLogRepository,
    private readonly clock: Clock,
    private readonly ids: IdGenerator,
  ) {}

  async execute(input: PostSalesReturnInput): Promise<Result<SalesReturnView>> {
    const now = this.clock.now();
    return this.uow.transaction(async (tx) => {
      const row = await this.returns.findById(tx, input.companyId, input.id);
      if (!row) {
        return failWith<SalesReturnView>('SALES.RETURN_NOT_FOUND', 'Sales return not found', {
          id: input.id,
        });
      }
      const salesReturn = row.salesReturn;
      const props = salesReturn.snapshot;
      if (props.status !== 'approved') {
        return failWith<SalesReturnView>(
          'SALES.INVALID_STATE',
          'Only an approved return can post',
          {
            status: props.status,
          },
        );
      }

      const delivery = await this.deliveries.lockById(tx, input.companyId, props.deliveryId);
      if (!delivery) {
        return failWith<SalesReturnView>('SALES.DELIVERY_NOT_FOUND', 'Delivery not found', {
          id: props.deliveryId,
        });
      }
      const recorded = delivery.recordReturn(
        props.lines.map((line) => ({ lineId: line.deliveryLineId, quantity: line.quantity })),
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

      let cost = Money.zero(props.currency);
      for (const line of props.lines) {
        const deliveryLine = recorded.value.lineById(line.deliveryLineId);
        if (!deliveryLine || deliveryLine.unitCost === null) {
          return failWith<SalesReturnView>(
            'SALES.INVALID_COST',
            'The delivery has no issue cost to return at',
            { deliveryLineId: line.deliveryLineId },
          );
        }
        const key = balanceKey(props.warehouseId, line.itemId);
        const balance = balances.get(key);
        if (!balance) {
          throw new Error('A locked balance disappeared inside its own transaction');
        }
        const posted = await persistMovement(tx, this.inventory, balance, {
          kind: 'receipt',
          quantity: line.quantity,
          unitCost: deliveryLine.unitCost,
          movementDate: props.returnDate,
          sourceType: 'sales_return',
          sourceId: props.id,
          sourceLineNo: line.lineNo,
          reason: `Sales return ${props.docNo}`,
          transactionId: this.ids.next(),
          actorId: input.actorId,
          now,
        });
        if (!posted.ok) {
          return fail(posted.error);
        }
        balances.set(key, posted.value.balance);
        cost = cost.add(posted.value.transaction.snapshot.amountDelta);
      }

      const savedDelivery = await this.deliveries.update(tx, recorded.value);
      if (!savedDelivery) {
        return failWith<SalesReturnView>(
          'SALES.VERSION_CONFLICT',
          'This delivery was changed by somebody else; reload and try again',
        );
      }

      const entry = await this.posting.post(tx, {
        companyId: input.companyId,
        entryDate: props.returnDate,
        memo: `Sales return ${props.docNo}`,
        sourceType: 'sales_return',
        sourceId: props.id,
        sourceEvent: 'posted',
        event: {
          type: 'salesReturn',
          net: props.netAmount,
          tax: props.taxAmount,
          cost,
          partyId: props.customerPartyId,
        },
        actorId: input.actorId,
        ip: input.ip,
      });
      if (!entry.ok) {
        return fail(entry.error);
      }

      const moved = salesReturn.post({ actorId: input.actorId, now });
      if (!moved.ok) {
        return fail(moved.error);
      }
      const saved = await this.returns.update(tx, moved.value);
      if (!saved) {
        return failWith<SalesReturnView>(
          'SALES.VERSION_CONFLICT',
          'This return was changed by somebody else; reload and try again',
        );
      }

      await this.audit.append(tx, {
        id: this.ids.next(),
        companyId: input.companyId,
        actorId: input.actorId,
        action: 'sales.return.posted',
        entityType: 'sales_return',
        entityId: props.id,
        before: { status: props.status },
        after: {
          status: 'posted',
          journalEntryId: entry.value.entry?.id ?? null,
          docNo: props.docNo,
          deliveryId: props.deliveryId,
          costAmount: cost.toStorageString(),
        },
        ip: input.ip,
        createdAt: now,
      });

      const reloaded = await this.returns.findById(tx, input.companyId, props.id);
      if (!reloaded) {
        throw new Error('The sales return disappeared inside its own transaction');
      }
      return ok(toSalesReturnView(reloaded));
    });
  }
}

export class ListSalesReturnsUseCase {
  constructor(
    private readonly uow: UnitOfWork,
    private readonly returns: SalesReturnRepository,
  ) {}

  async execute(companyId: string, query: ListSalesReturnsQuery): Promise<SalesReturnView[]> {
    const rows = await this.uow.transaction((tx) =>
      this.returns.list(tx, companyId, {
        status: query.status,
        deliveryId: query.deliveryId,
        customerPartyId: query.customerPartyId,
        limit: query.limit,
      }),
    );
    return rows.map(toSalesReturnView);
  }
}

export class GetSalesReturnUseCase {
  constructor(
    private readonly uow: UnitOfWork,
    private readonly returns: SalesReturnRepository,
  ) {}

  async execute(companyId: string, id: string): Promise<Result<SalesReturnView>> {
    return this.uow.transaction(async (tx) => {
      const row = await this.returns.findById(tx, companyId, id);
      if (!row) {
        return failWith<SalesReturnView>('SALES.RETURN_NOT_FOUND', 'Sales return not found', {
          id,
        });
      }
      return ok(toSalesReturnView(row));
    });
  }
}

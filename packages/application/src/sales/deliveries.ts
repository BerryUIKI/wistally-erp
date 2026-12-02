import type { CreateDeliveryRequest, DeliveryView, ListDeliveriesQuery } from '@wistally/contracts';
import type {
  AuditLogRepository,
  CompanyRepository,
  Delivery,
  DeliveryCost,
  DeliveryListRow,
  DeliveryRepository,
  DocumentSequenceRepository,
  InventoryRepository,
  SalesOrderRepository,
} from '@wistally/domain';
import { Delivery as DeliveryModel } from '@wistally/domain';
import type { Clock, IdGenerator, Result, Tx, UnitOfWork } from '@wistally/kernel';
import { Quantity, businessDate, fail, failWith, ok } from '@wistally/kernel';

import { periodKeyOf } from '../accounting/journals.js';
import type { PostingService } from '../accounting/posting.js';
import type { JournalReverser } from '../accounting/reversal-service.js';
import { balanceKey, lockBalances, persistMovement } from '../inventory/posting.js';
import type { SalesOrderCommand } from './orders.js';

export interface CreateDeliveryInput extends CreateDeliveryRequest, SalesOrderCommand {}

export function toDeliveryView(row: DeliveryListRow): DeliveryView {
  const props = row.delivery.snapshot;
  return {
    id: props.id,
    docNo: props.docNo,
    salesOrderId: props.salesOrderId,
    orderDocNo: row.orderDocNo,
    customerPartyId: props.customerPartyId,
    customerCode: row.customerCode,
    customerName: row.customerName,
    warehouseId: props.warehouseId,
    warehouseCode: row.warehouseCode,
    warehouseName: row.warehouseName,
    deliveryDate: props.deliveryDate,
    status: props.status,
    currency: props.currency,
    netAmount: props.netAmount.toStorageString(),
    taxAmount: props.taxAmount.toStorageString(),
    grossAmount: props.grossAmount.toStorageString(),
    costAmount: props.costAmount?.toStorageString() ?? null,
    note: props.note,
    lines: row.lines.map(({ line, itemSku, itemName, baseUomCode }) => ({
      id: line.id,
      lineNo: line.lineNo,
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
      unitCost: line.unitCost?.toStorageString() ?? null,
      costAmount: line.costAmount?.toStorageString() ?? null,
      invoicedQuantity: line.invoicedQuantity.toStorageString(),
      remainingToInvoice: row.delivery.outstandingToInvoice(line).toStorageString(),
      returnedQuantity: line.returnedQuantity.toStorageString(),
      remainingToReturn: row.delivery.outstandingToReturn(line).toStorageString(),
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

function auditSnapshot(delivery: Delivery): Record<string, unknown> {
  const props = delivery.snapshot;
  return {
    docNo: props.docNo,
    salesOrderId: props.salesOrderId,
    warehouseId: props.warehouseId,
    deliveryDate: props.deliveryDate,
    status: props.status,
    netAmount: props.netAmount.toStorageString(),
    taxAmount: props.taxAmount.toStorageString(),
    grossAmount: props.grossAmount.toStorageString(),
    costAmount: props.costAmount?.toStorageString() ?? null,
    lines: props.lines.map((line) => ({
      itemId: line.itemId,
      salesOrderLineId: line.salesOrderLineId,
      quantity: line.quantity.toStorageString(),
      unitPrice: line.unitPrice.toStorageString(),
    })),
  };
}

export class CreateDeliveryUseCase {
  constructor(
    private readonly uow: UnitOfWork,
    private readonly deliveries: DeliveryRepository,
    private readonly orders: SalesOrderRepository,
    private readonly sequences: DocumentSequenceRepository,
    private readonly audit: AuditLogRepository,
    private readonly clock: Clock,
    private readonly ids: IdGenerator,
  ) {}

  async execute(input: CreateDeliveryInput): Promise<Result<DeliveryView>> {
    const now = this.clock.now();
    return this.uow.transaction(async (tx) => {
      const orderRow = await this.orders.findById(tx, input.companyId, input.salesOrderId);
      if (!orderRow) {
        return failWith<DeliveryView>('SALES.ORDER_NOT_FOUND', 'Sales order not found', {
          id: input.salesOrderId,
        });
      }

      const lines = [];
      for (const line of input.lines) {
        let quantity: Quantity;
        try {
          quantity = Quantity.fromString(line.quantity);
        } catch {
          return failWith<DeliveryView>(
            'SALES.INVALID_QUANTITY',
            'Use a quantity with up to six decimals',
            { value: line.quantity },
          );
        }
        lines.push({
          id: this.ids.next(),
          salesOrderLineId: line.salesOrderLineId,
          quantity,
        });
      }

      const docNo = await this.sequences.allocate(tx, {
        companyId: input.companyId,
        docType: 'delivery',
        periodKey: periodKeyOf(input.deliveryDate),
        prefix: 'DN',
        padding: 4,
      });

      const created = DeliveryModel.create({
        id: this.ids.next(),
        companyId: input.companyId,
        docNo: docNo.docNo,
        order: orderRow.order,
        deliveryDate: input.deliveryDate,
        note: input.note ?? null,
        lines,
        actorId: input.actorId,
        now,
      });
      if (!created.ok) {
        return fail(created.error);
      }
      await this.deliveries.insert(tx, created.value);
      await this.audit.append(tx, {
        id: this.ids.next(),
        companyId: input.companyId,
        actorId: input.actorId,
        action: 'sales.delivery.created',
        entityType: 'delivery',
        entityId: created.value.snapshot.id,
        before: null,
        after: auditSnapshot(created.value),
        ip: input.ip,
        createdAt: now,
      });

      const reloaded = await this.deliveries.findById(
        tx,
        input.companyId,
        created.value.snapshot.id,
      );
      if (!reloaded) {
        throw new Error('The delivery disappeared inside its own transaction');
      }
      return ok(toDeliveryView(reloaded));
    });
  }
}

abstract class DeliveryActionUseCase {
  constructor(
    protected readonly uow: UnitOfWork,
    protected readonly deliveries: DeliveryRepository,
    protected readonly audit: AuditLogRepository,
    protected readonly clock: Clock,
    protected readonly ids: IdGenerator,
  ) {}

  protected abstract readonly action: string;
  protected abstract transition(
    delivery: Delivery,
    input: { actorId: string; now: Date },
  ): Result<Delivery>;

  async execute(
    companyId: string,
    id: string,
    actorId: string,
    ip: string | null,
  ): Promise<Result<DeliveryView>> {
    const now = this.clock.now();
    return this.uow.transaction(async (tx) => {
      const row = await this.deliveries.findById(tx, companyId, id);
      if (!row) {
        return failWith<DeliveryView>('SALES.DELIVERY_NOT_FOUND', 'Delivery not found', { id });
      }
      const moved = this.transition(row.delivery, { actorId, now });
      if (!moved.ok) {
        return fail(moved.error);
      }
      const saved = await this.deliveries.update(tx, moved.value);
      if (!saved) {
        return failWith<DeliveryView>(
          'SALES.VERSION_CONFLICT',
          'This delivery was changed by somebody else; reload and try again',
        );
      }
      await this.audit.append(tx, {
        id: this.ids.next(),
        companyId,
        actorId,
        action: this.action,
        entityType: 'delivery',
        entityId: id,
        before: { status: row.delivery.snapshot.status },
        after: { status: moved.value.snapshot.status },
        ip,
        createdAt: now,
      });

      const reloaded = await this.deliveries.findById(tx, companyId, id);
      if (!reloaded) {
        throw new Error('The delivery disappeared inside its own transaction');
      }
      return ok(toDeliveryView(reloaded));
    });
  }
}

export class SubmitDeliveryUseCase extends DeliveryActionUseCase {
  protected readonly action = 'sales.delivery.submitted';
  protected transition(delivery: Delivery, input: { actorId: string; now: Date }) {
    return delivery.submit(input);
  }
}

export class ApproveDeliveryUseCase extends DeliveryActionUseCase {
  protected readonly action = 'sales.delivery.approved';
  protected transition(delivery: Delivery, input: { actorId: string; now: Date }) {
    return delivery.approve(input);
  }
}

export class CancelDeliveryUseCase extends DeliveryActionUseCase {
  protected readonly action = 'sales.delivery.cancelled';
  protected transition(delivery: Delivery, input: { actorId: string; now: Date }) {
    return delivery.cancel(input);
  }
}

export interface PostDeliveryInput {
  readonly companyId: string;
  readonly id: string;
  readonly actorId: string;
  readonly ip: string | null;
}

/**
 * Posts a delivery: stock out at the moving average, the order's delivered
 * quantity, the cost on the document, and the cost-of-sales entry, all in one
 * transaction.
 *
 * The order row is locked before the balances are touched, and the
 * over-delivery check runs again under that lock: a draft delivery may have
 * been created when there was still room, and another delivery may have taken
 * it by the time this one posts.
 */
export class PostDeliveryUseCase {
  constructor(
    private readonly uow: UnitOfWork,
    private readonly deliveries: DeliveryRepository,
    private readonly orders: SalesOrderRepository,
    private readonly inventory: InventoryRepository,
    private readonly posting: PostingService,
    private readonly reverser: JournalReverser,
    private readonly companies: CompanyRepository,
    private readonly audit: AuditLogRepository,
    private readonly clock: Clock,
    private readonly ids: IdGenerator,
  ) {}

  async execute(input: PostDeliveryInput): Promise<Result<DeliveryView>> {
    const now = this.clock.now();
    return this.uow.transaction(async (tx) => {
      const row = await this.deliveries.findById(tx, input.companyId, input.id);
      if (!row) {
        return failWith<DeliveryView>('SALES.DELIVERY_NOT_FOUND', 'Delivery not found', {
          id: input.id,
        });
      }
      const delivery = row.delivery;
      const props = delivery.snapshot;
      if (props.status !== 'approved') {
        return failWith<DeliveryView>('SALES.INVALID_STATE', 'Only an approved delivery can post', {
          status: props.status,
        });
      }

      if (props.reversalOfId !== null) {
        return this.postReversal(tx, delivery, input);
      }

      const order = await this.orders.lockById(tx, input.companyId, props.salesOrderId);
      if (!order) {
        return failWith<DeliveryView>('SALES.ORDER_NOT_FOUND', 'Sales order not found', {
          id: props.salesOrderId,
        });
      }
      const delivered = order.recordDelivery(
        props.lines.map((line) => ({
          lineId: line.salesOrderLineId,
          quantity: line.quantity,
        })),
        { actorId: input.actorId, now },
      );
      if (!delivered.ok) {
        return fail(delivered.error);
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

      const costs: DeliveryCost[] = [];
      for (const line of props.lines) {
        const key = balanceKey(props.warehouseId, line.itemId);
        const balance = balances.get(key);
        if (!balance) {
          throw new Error('A locked balance disappeared inside its own transaction');
        }
        const posted = await persistMovement(tx, this.inventory, balance, {
          kind: 'issue',
          quantity: line.quantity,
          movementDate: props.deliveryDate,
          sourceType: 'sales_shipment',
          sourceId: props.id,
          sourceLineNo: line.lineNo,
          reason: `Delivery ${props.docNo}`,
          transactionId: this.ids.next(),
          actorId: input.actorId,
          now,
        });
        if (!posted.ok) {
          return fail(posted.error);
        }
        balances.set(key, posted.value.balance);
        const movement = posted.value.transaction.snapshot;
        costs.push({
          lineId: line.id,
          unitCost: movement.unitCost,
          costAmount: movement.amountDelta.abs(),
        });
      }

      const moved = delivery.post(costs, { actorId: input.actorId, now });
      if (!moved.ok) {
        return fail(moved.error);
      }
      const cost = moved.value.snapshot.costAmount;
      if (cost === null) {
        throw new Error('A posted delivery lost its cost inside its own transaction');
      }

      const orderSaved = await this.orders.update(tx, delivered.value);
      if (!orderSaved) {
        return failWith<DeliveryView>(
          'SALES.VERSION_CONFLICT',
          'This order was changed by somebody else; reload and try again',
        );
      }

      const entry = await this.posting.post(tx, {
        companyId: input.companyId,
        entryDate: props.deliveryDate,
        memo: `Delivery ${props.docNo}`,
        sourceType: 'delivery',
        sourceId: props.id,
        sourceEvent: 'posted',
        event: { type: 'salesShipment', cost },
        actorId: input.actorId,
        ip: input.ip,
      });
      if (!entry.ok) {
        return fail(entry.error);
      }

      const saved = await this.deliveries.update(tx, moved.value);
      if (!saved) {
        return failWith<DeliveryView>(
          'SALES.VERSION_CONFLICT',
          'This delivery was changed by somebody else; reload and try again',
        );
      }

      await this.audit.append(tx, {
        id: this.ids.next(),
        companyId: input.companyId,
        actorId: input.actorId,
        action: 'sales.delivery.posted',
        entityType: 'delivery',
        entityId: props.id,
        before: { status: props.status },
        after: {
          status: 'posted',
          journalEntryId: entry.value.entry?.id ?? null,
          docNo: props.docNo,
          costAmount: cost.toStorageString(),
        },
        ip: input.ip,
        createdAt: now,
      });

      const reloaded = await this.deliveries.findById(tx, input.companyId, props.id);
      if (!reloaded) {
        throw new Error('The delivery disappeared inside its own transaction');
      }
      return ok(toDeliveryView(reloaded));
    });
  }
  /**
   * Posts the document that reverses a delivery.
   *
   * The goods come back into stock at the original cost (`docs/03 §8` rule 5),
   * the order's delivered quantity comes back down, and the cost-of-sales entry
   * is reversed in the currently open period. A delivery whose goods have been
   * invoiced or returned cannot be reversed until those documents are undone.
   */
  private async postReversal(
    tx: Tx,
    reversal: Delivery,
    input: PostDeliveryInput,
  ): Promise<Result<DeliveryView>> {
    const now = this.clock.now();
    const props = reversal.snapshot;
    const originalId = props.reversalOfId as string;

    const originalRow = await this.deliveries.findById(tx, input.companyId, originalId);
    if (!originalRow) {
      return failWith<DeliveryView>(
        'SALES.DELIVERY_NOT_FOUND',
        'The delivery this document reverses no longer exists',
        { id: originalId },
      );
    }
    const original = originalRow.delivery;
    if (original.snapshot.status !== 'posted') {
      return failWith<DeliveryView>(
        'SALES.INVALID_STATE',
        'Only a posted delivery can be reversed',
        {
          status: original.snapshot.status,
        },
      );
    }
    if (original.snapshot.lines.some((line) => !line.invoicedQuantity.isZero())) {
      return failWith<DeliveryView>(
        'SALES.DELIVERY_INVOICED',
        'Reverse the invoices against this delivery first',
        { docNo: original.snapshot.docNo },
      );
    }
    if (original.snapshot.lines.some((line) => !line.returnedQuantity.isZero())) {
      return failWith<DeliveryView>(
        'SALES.DELIVERY_RETURNED',
        'Returns have been posted against this delivery; it cannot be reversed',
        { docNo: original.snapshot.docNo },
      );
    }

    const order = await this.orders.lockById(tx, input.companyId, original.snapshot.salesOrderId);
    if (!order) {
      return failWith<DeliveryView>('SALES.ORDER_NOT_FOUND', 'Sales order not found', {
        id: original.snapshot.salesOrderId,
      });
    }
    const released = order.releaseDelivery(
      original.snapshot.lines.map((line) => ({
        lineId: line.salesOrderLineId,
        quantity: line.quantity,
      })),
      { actorId: input.actorId, now },
    );
    if (!released.ok) {
      return fail(released.error);
    }
    const orderSaved = await this.orders.update(tx, released.value);
    if (!orderSaved) {
      return failWith<DeliveryView>(
        'SALES.VERSION_CONFLICT',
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

    const costs: DeliveryCost[] = [];
    for (const [index, line] of original.snapshot.lines.entries()) {
      if (line.unitCost === null) {
        return failWith<DeliveryView>(
          'SALES.INVALID_COST',
          'The delivery has no issue cost to reverse',
          { lineId: line.id },
        );
      }
      const key = balanceKey(original.snapshot.warehouseId, line.itemId);
      const balance = balances.get(key);
      if (!balance) {
        throw new Error('A locked balance disappeared inside its own transaction');
      }
      const posted = await persistMovement(tx, this.inventory, balance, {
        kind: 'receipt',
        quantity: line.quantity,
        unitCost: line.unitCost,
        movementDate: props.deliveryDate,
        sourceType: 'sales_shipment',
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
      const movement = posted.value.transaction.snapshot;
      const reversalLine = props.lines[index];
      if (!reversalLine) {
        throw new Error('The reversal lost a line inside its own transaction');
      }
      costs.push({
        lineId: reversalLine.id,
        unitCost: movement.unitCost,
        costAmount: movement.amountDelta.abs(),
      });
    }

    const company = await this.companies.findById(tx, input.companyId);
    if (!company) {
      return failWith<DeliveryView>('ORG.COMPANY_NOT_FOUND', 'Company not found');
    }
    const entry = await this.reverser.reverseBySource(tx, {
      companyId: input.companyId,
      sourceType: 'delivery',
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
    const originalSaved = await this.deliveries.update(tx, marked.value);
    if (!originalSaved) {
      return failWith<DeliveryView>(
        'SALES.VERSION_CONFLICT',
        'This delivery was changed by somebody else; reload and try again',
      );
    }

    const moved = reversal.post(costs, { actorId: input.actorId, now });
    if (!moved.ok) {
      return fail(moved.error);
    }
    const saved = await this.deliveries.update(tx, moved.value);
    if (!saved) {
      return failWith<DeliveryView>(
        'SALES.VERSION_CONFLICT',
        'This delivery was changed by somebody else; reload and try again',
      );
    }

    await this.audit.append(tx, {
      id: this.ids.next(),
      companyId: input.companyId,
      actorId: input.actorId,
      action: 'sales.delivery.reversed',
      entityType: 'delivery',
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

    const reloaded = await this.deliveries.findById(tx, input.companyId, props.id);
    if (!reloaded) {
      throw new Error('The delivery disappeared inside its own transaction');
    }
    return ok(toDeliveryView(reloaded));
  }
}

export interface ReverseDeliveryInput {
  readonly companyId: string;
  readonly id: string;
  readonly actorId: string;
  readonly ip: string | null;
  readonly reason?: string | undefined;
  /** Business date for the reversal document; defaults to today. */
  readonly date?: string | undefined;
}

/**
 * Opens the reversing document for a posted delivery.
 *
 * The reversal is a document of its own: it is submitted, approved and posted
 * like any other, and only the posting touches stock and the ledger.
 */
export class ReverseDeliveryUseCase {
  constructor(
    private readonly uow: UnitOfWork,
    private readonly deliveries: DeliveryRepository,
    private readonly companies: CompanyRepository,
    private readonly sequences: DocumentSequenceRepository,
    private readonly audit: AuditLogRepository,
    private readonly clock: Clock,
    private readonly ids: IdGenerator,
  ) {}

  async execute(input: ReverseDeliveryInput): Promise<Result<DeliveryView>> {
    const now = this.clock.now();
    return this.uow.transaction(async (tx) => {
      const row = await this.deliveries.findById(tx, input.companyId, input.id);
      if (!row) {
        return failWith<DeliveryView>('SALES.DELIVERY_NOT_FOUND', 'Delivery not found', {
          id: input.id,
        });
      }
      if (row.delivery.snapshot.status !== 'posted') {
        return failWith<DeliveryView>(
          'SALES.DELIVERY_NOT_POSTED',
          'Only a posted delivery can be reversed',
          {
            status: row.delivery.snapshot.status,
          },
        );
      }
      if (row.delivery.snapshot.lines.some((line) => !line.invoicedQuantity.isZero())) {
        return failWith<DeliveryView>(
          'SALES.DELIVERY_INVOICED',
          'Reverse the invoices against this delivery first',
          { docNo: row.delivery.snapshot.docNo },
        );
      }
      if (row.delivery.snapshot.lines.some((line) => !line.returnedQuantity.isZero())) {
        return failWith<DeliveryView>(
          'SALES.DELIVERY_RETURNED',
          'Returns have been posted against this delivery; it cannot be reversed',
          { docNo: row.delivery.snapshot.docNo },
        );
      }
      const company = await this.companies.findById(tx, input.companyId);
      if (!company) {
        return failWith<DeliveryView>('ORG.COMPANY_NOT_FOUND', 'Company not found');
      }
      const reversalDate = input.date ?? businessDate(now, company.timezone);

      const docNo = await this.sequences.allocate(tx, {
        companyId: input.companyId,
        docType: 'delivery',
        periodKey: periodKeyOf(reversalDate),
        prefix: 'DN',
        padding: 4,
      });

      const created = DeliveryModel.createReversal(row.delivery, {
        id: this.ids.next(),
        docNo: docNo.docNo,
        deliveryDate: reversalDate,
        note: input.reason?.trim() || `Reversal of ${row.delivery.snapshot.docNo}`,
        lineIds: row.delivery.snapshot.lines.map(() => this.ids.next()),
        actorId: input.actorId,
        now,
      });
      if (!created.ok) {
        return fail(created.error);
      }
      await this.deliveries.insert(tx, created.value);
      await this.audit.append(tx, {
        id: this.ids.next(),
        companyId: input.companyId,
        actorId: input.actorId,
        action: 'sales.delivery.reversal_created',
        entityType: 'delivery',
        entityId: created.value.snapshot.id,
        before: null,
        after: {
          docNo: created.value.snapshot.docNo,
          reversalOfId: row.delivery.snapshot.id,
          reversalOfDocNo: row.delivery.snapshot.docNo,
        },
        ip: input.ip,
        createdAt: now,
      });

      const reloaded = await this.deliveries.findById(
        tx,
        input.companyId,
        created.value.snapshot.id,
      );
      if (!reloaded) {
        throw new Error('The reversal disappeared inside its own transaction');
      }
      return ok(toDeliveryView(reloaded));
    });
  }
}

export class ListDeliveriesUseCase {
  constructor(
    private readonly uow: UnitOfWork,
    private readonly deliveries: DeliveryRepository,
  ) {}

  async execute(companyId: string, query: ListDeliveriesQuery): Promise<DeliveryView[]> {
    const rows = await this.uow.transaction((tx) =>
      this.deliveries.list(tx, companyId, {
        status: query.status,
        salesOrderId: query.salesOrderId,
        customerPartyId: query.customerPartyId,
        limit: query.limit,
      }),
    );
    return rows.map(toDeliveryView);
  }
}

export class GetDeliveryUseCase {
  constructor(
    private readonly uow: UnitOfWork,
    private readonly deliveries: DeliveryRepository,
  ) {}

  async execute(companyId: string, id: string): Promise<Result<DeliveryView>> {
    return this.uow.transaction(async (tx) => {
      const row = await this.deliveries.findById(tx, companyId, id);
      if (!row) {
        return failWith<DeliveryView>('SALES.DELIVERY_NOT_FOUND', 'Delivery not found', { id });
      }
      return ok(toDeliveryView(row));
    });
  }
}

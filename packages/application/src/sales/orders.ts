import type {
  CreateSalesOrderRequest,
  ListSalesOrdersQuery,
  SalesOrderApprovalView,
  SalesOrderView,
  UpdateSalesOrderRequest,
} from '@wistally/contracts';
import type {
  AuditLogRepository,
  CompanyRepository,
  DocumentSequenceRepository,
  ItemRepository,
  OpenItemRepository,
  PartyRepository,
  SalesOrder,
  SalesOrderLineInput,
  SalesOrderListRow,
  SalesOrderRepository,
  WarehouseRepository,
} from '@wistally/domain';
import { SalesOrder as SalesOrderModel, checkCredit, parseTaxRate } from '@wistally/domain';
import type { Clock, IdGenerator, Result, Tx, UnitOfWork } from '@wistally/kernel';
import { Money, Quantity, fail, failWith, ok } from '@wistally/kernel';

import { periodKeyOf } from '../accounting/journals.js';

export interface SalesOrderCommand {
  readonly companyId: string;
  readonly actorId: string;
  readonly ip: string | null;
}

export interface CreateSalesOrderInput extends CreateSalesOrderRequest, SalesOrderCommand {}
export interface UpdateSalesOrderInput extends UpdateSalesOrderRequest, SalesOrderCommand {
  readonly id: string;
}

export function toSalesOrderView(row: SalesOrderListRow): SalesOrderView {
  const props = row.order.snapshot;
  return {
    id: props.id,
    docNo: props.docNo,
    customerPartyId: props.customerPartyId,
    customerCode: row.customerCode,
    customerName: row.customerName,
    warehouseId: props.warehouseId,
    warehouseCode: row.warehouseCode,
    warehouseName: row.warehouseName,
    orderDate: props.orderDate,
    expectedDate: props.expectedDate,
    status: props.status,
    currency: props.currency,
    netAmount: props.netAmount.toStorageString(),
    taxAmount: props.taxAmount.toStorageString(),
    grossAmount: props.grossAmount.toStorageString(),
    note: props.note,
    lines: row.lines.map(({ line, itemSku, itemName, baseUomCode }) => ({
      id: line.id,
      lineNo: line.lineNo,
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
      deliveredQuantity: line.deliveredQuantity.toStorageString(),
      remainingQuantity: row.order.remainingQuantity(line).toStorageString(),
    })),
    approvedAt: props.approvedAt?.toISOString() ?? null,
    approvedBy: props.approvedBy,
    createdAt: props.createdAt.toISOString(),
    createdBy: props.createdBy,
    updatedAt: props.updatedAt.toISOString(),
    version: props.version,
  };
}

function auditSnapshot(order: SalesOrder): Record<string, unknown> {
  const props = order.snapshot;
  return {
    docNo: props.docNo,
    customerPartyId: props.customerPartyId,
    warehouseId: props.warehouseId,
    orderDate: props.orderDate,
    expectedDate: props.expectedDate,
    status: props.status,
    netAmount: props.netAmount.toStorageString(),
    taxAmount: props.taxAmount.toStorageString(),
    grossAmount: props.grossAmount.toStorageString(),
    lines: props.lines.map((line) => ({
      itemId: line.itemId,
      quantity: line.quantity.toStorageString(),
      unitPrice: line.unitPrice.toStorageString(),
      taxRate: line.taxRate.toStorageString(),
    })),
  };
}

interface ParsedLines {
  readonly lines: readonly SalesOrderLineInput[];
}

function parseLines(
  lines: readonly { itemId: string; quantity: string; unitPrice: string; taxRate: string }[],
  currency: string,
  ids: IdGenerator,
): Result<ParsedLines> {
  const parsed: SalesOrderLineInput[] = [];
  for (const line of lines) {
    let quantity: Quantity;
    let unitPrice: Money;
    try {
      quantity = Quantity.fromString(line.quantity);
      unitPrice = Money.fromString(line.unitPrice, currency);
    } catch {
      return failWith('SALES.INVALID_LINE', 'Use numeric quantities and prices', {
        itemId: line.itemId,
      });
    }
    const taxRate = parseTaxRate(line.taxRate);
    if (!taxRate.ok) {
      return fail(taxRate.error);
    }
    parsed.push({
      id: ids.next(),
      itemId: line.itemId,
      quantity,
      unitPrice,
      taxRate: taxRate.value,
    });
  }
  return ok({ lines: parsed });
}

export class CreateSalesOrderUseCase {
  constructor(
    private readonly uow: UnitOfWork,
    private readonly orders: SalesOrderRepository,
    private readonly parties: PartyRepository,
    private readonly warehouses: WarehouseRepository,
    private readonly items: ItemRepository,
    private readonly companies: CompanyRepository,
    private readonly sequences: DocumentSequenceRepository,
    private readonly audit: AuditLogRepository,
    private readonly clock: Clock,
    private readonly ids: IdGenerator,
  ) {}

  async execute(input: CreateSalesOrderInput): Promise<Result<SalesOrderView>> {
    const now = this.clock.now();
    return this.uow.transaction(async (tx) => {
      const company = await this.companies.findById(tx, input.companyId);
      if (!company) {
        return failWith<SalesOrderView>('ORG.COMPANY_NOT_FOUND', 'Company not found');
      }
      const currency = company.baseCurrency;

      const customer = await this.parties.findById(tx, input.companyId, input.customerPartyId);
      if (!customer) {
        return failWith<SalesOrderView>('PARTY.PARTY_NOT_FOUND', 'Customer not found', {
          id: input.customerPartyId,
        });
      }
      if (!customer.snapshot.roles.includes('customer')) {
        return failWith<SalesOrderView>(
          'SALES.CUSTOMER_ROLE_REQUIRED',
          'That party is not a customer',
          { id: input.customerPartyId },
        );
      }
      if (!customer.snapshot.isActive) {
        return failWith<SalesOrderView>('PARTY.PARTY_INACTIVE', 'That customer is inactive', {
          id: input.customerPartyId,
        });
      }

      const warehouse = await this.warehouses.findById(tx, input.companyId, input.warehouseId);
      if (!warehouse) {
        return failWith<SalesOrderView>('INVENTORY.WAREHOUSE_NOT_FOUND', 'Warehouse not found', {
          id: input.warehouseId,
        });
      }
      if (!warehouse.snapshot.isActive) {
        return failWith<SalesOrderView>(
          'INVENTORY.WAREHOUSE_INACTIVE',
          'Choose an active warehouse',
        );
      }

      const loaded = await this.items.findByIds(
        tx,
        input.companyId,
        input.lines.map((line) => line.itemId),
      );
      const itemsById = new Map(loaded.map((item) => [item.snapshot.id, item]));
      for (const line of input.lines) {
        const item = itemsById.get(line.itemId);
        if (!item) {
          return failWith<SalesOrderView>('INVENTORY.ITEM_NOT_FOUND', 'Item not found', {
            id: line.itemId,
          });
        }
        if (item.snapshot.itemType !== 'goods') {
          return failWith<SalesOrderView>(
            'INVENTORY.ITEM_NOT_STOCKABLE',
            'A sales order line must be a goods item',
            { id: line.itemId },
          );
        }
        if (!item.snapshot.isActive) {
          return failWith<SalesOrderView>('INVENTORY.ITEM_INACTIVE', 'That item is inactive', {
            id: line.itemId,
          });
        }
      }

      const parsed = parseLines(input.lines, currency, this.ids);
      if (!parsed.ok) {
        return fail(parsed.error);
      }

      const docNo = await this.sequences.allocate(tx, {
        companyId: input.companyId,
        docType: 'sales_order',
        periodKey: periodKeyOf(input.orderDate),
        prefix: 'SO',
        padding: 4,
      });

      const created = SalesOrderModel.create({
        id: this.ids.next(),
        companyId: input.companyId,
        docNo: docNo.docNo,
        customerPartyId: input.customerPartyId,
        warehouseId: input.warehouseId,
        orderDate: input.orderDate,
        expectedDate: input.expectedDate ?? null,
        note: input.note ?? null,
        currency,
        lines: parsed.value.lines,
        actorId: input.actorId,
        now,
      });
      if (!created.ok) {
        return fail(created.error);
      }
      await this.orders.insert(tx, created.value);
      await this.audit.append(tx, {
        id: this.ids.next(),
        companyId: input.companyId,
        actorId: input.actorId,
        action: 'sales.order.created',
        entityType: 'sales_order',
        entityId: created.value.snapshot.id,
        before: null,
        after: auditSnapshot(created.value),
        ip: input.ip,
        createdAt: now,
      });

      return this.view(tx, input.companyId, created.value.snapshot.id);
    });
  }

  private async view(tx: Tx, companyId: string, id: string): Promise<Result<SalesOrderView>> {
    const row = await this.orders.findById(tx, companyId, id);
    if (!row) {
      throw new Error('The sales order disappeared inside its own transaction');
    }
    return ok(toSalesOrderView(row));
  }
}

export class UpdateSalesOrderUseCase {
  constructor(
    private readonly uow: UnitOfWork,
    private readonly orders: SalesOrderRepository,
    private readonly parties: PartyRepository,
    private readonly warehouses: WarehouseRepository,
    private readonly items: ItemRepository,
    private readonly audit: AuditLogRepository,
    private readonly clock: Clock,
    private readonly ids: IdGenerator,
  ) {}

  async execute(input: UpdateSalesOrderInput): Promise<Result<SalesOrderView>> {
    const now = this.clock.now();
    return this.uow.transaction(async (tx) => {
      const row = await this.orders.findById(tx, input.companyId, input.id);
      if (!row) {
        return failWith<SalesOrderView>('SALES.ORDER_NOT_FOUND', 'Sales order not found', {
          id: input.id,
        });
      }
      if (row.order.snapshot.status !== 'draft') {
        return failWith<SalesOrderView>(
          'SALES.ORDER_NOT_DRAFT',
          'Only a draft order can be edited',
          { status: row.order.snapshot.status },
        );
      }

      const customer = await this.parties.findById(tx, input.companyId, input.customerPartyId);
      if (!customer || !customer.snapshot.roles.includes('customer')) {
        return failWith<SalesOrderView>(
          'SALES.CUSTOMER_ROLE_REQUIRED',
          'That party is not a customer',
          { id: input.customerPartyId },
        );
      }
      const warehouse = await this.warehouses.findById(tx, input.companyId, input.warehouseId);
      if (!warehouse || !warehouse.snapshot.isActive) {
        return failWith<SalesOrderView>(
          'INVENTORY.WAREHOUSE_NOT_FOUND',
          'Choose an active warehouse',
        );
      }
      const loaded = await this.items.findByIds(
        tx,
        input.companyId,
        input.lines.map((line) => line.itemId),
      );
      const itemsById = new Map(loaded.map((item) => [item.snapshot.id, item]));
      for (const line of input.lines) {
        const item = itemsById.get(line.itemId);
        if (!item || item.snapshot.itemType !== 'goods') {
          return failWith<SalesOrderView>(
            'INVENTORY.ITEM_NOT_STOCKABLE',
            'A sales order line must be an existing goods item',
            { id: line.itemId },
          );
        }
      }

      const parsed = parseLines(input.lines, row.order.snapshot.currency, this.ids);
      if (!parsed.ok) {
        return fail(parsed.error);
      }

      const edited = row.order.updateDraft({
        customerPartyId: input.customerPartyId,
        warehouseId: input.warehouseId,
        orderDate: input.orderDate,
        expectedDate: input.expectedDate ?? null,
        note: input.note ?? null,
        lines: parsed.value.lines,
        actorId: input.actorId,
        now,
      });
      if (!edited.ok) {
        return fail(edited.error);
      }
      const saved = await this.orders.replaceDraft(tx, edited.value);
      if (!saved) {
        return failWith<SalesOrderView>(
          'SALES.VERSION_CONFLICT',
          'This order was changed by somebody else; reload and try again',
        );
      }
      await this.audit.append(tx, {
        id: this.ids.next(),
        companyId: input.companyId,
        actorId: input.actorId,
        action: 'sales.order.updated',
        entityType: 'sales_order',
        entityId: input.id,
        before: auditSnapshot(row.order),
        after: auditSnapshot(edited.value),
        ip: input.ip,
        createdAt: now,
      });

      const reloaded = await this.orders.findById(tx, input.companyId, input.id);
      if (!reloaded) {
        throw new Error('The sales order disappeared inside its own transaction');
      }
      return ok(toSalesOrderView(reloaded));
    });
  }
}

/** Submit and cancel differ only in which transition they ask for. */
abstract class SalesOrderActionUseCase {
  constructor(
    protected readonly uow: UnitOfWork,
    protected readonly orders: SalesOrderRepository,
    protected readonly audit: AuditLogRepository,
    protected readonly clock: Clock,
    protected readonly ids: IdGenerator,
  ) {}

  protected abstract readonly action: string;
  protected abstract transition(
    order: SalesOrder,
    input: { actorId: string; now: Date },
  ): Result<SalesOrder>;

  async execute(
    companyId: string,
    id: string,
    actorId: string,
    ip: string | null,
  ): Promise<Result<SalesOrderView>> {
    const now = this.clock.now();
    return this.uow.transaction(async (tx) => {
      const row = await this.orders.findById(tx, companyId, id);
      if (!row) {
        return failWith<SalesOrderView>('SALES.ORDER_NOT_FOUND', 'Sales order not found', { id });
      }
      const moved = this.transition(row.order, { actorId, now });
      if (!moved.ok) {
        return fail(moved.error);
      }
      const saved = await this.orders.update(tx, moved.value);
      if (!saved) {
        return failWith<SalesOrderView>(
          'SALES.VERSION_CONFLICT',
          'This order was changed by somebody else; reload and try again',
        );
      }
      await this.audit.append(tx, {
        id: this.ids.next(),
        companyId,
        actorId,
        action: this.action,
        entityType: 'sales_order',
        entityId: id,
        before: { status: row.order.snapshot.status },
        after: { status: moved.value.snapshot.status },
        ip,
        createdAt: now,
      });

      const reloaded = await this.orders.findById(tx, companyId, id);
      if (!reloaded) {
        throw new Error('The sales order disappeared inside its own transaction');
      }
      return ok(toSalesOrderView(reloaded));
    });
  }
}

export class SubmitSalesOrderUseCase extends SalesOrderActionUseCase {
  protected readonly action = 'sales.order.submitted';
  protected transition(order: SalesOrder, input: { actorId: string; now: Date }) {
    return order.submit(input);
  }
}

export class CancelSalesOrderUseCase extends SalesOrderActionUseCase {
  protected readonly action = 'sales.order.cancelled';
  protected transition(order: SalesOrder, input: { actorId: string; now: Date }) {
    return order.cancel(input);
  }
}

/**
 * Approves an order, running the credit check of `docs/03 §11`.
 *
 * Exposure is what the customer already owes (receivable open items) plus this
 * order's gross. A limit of zero means no limit is on file. The company's
 * `creditCheckMode` decides whether an over-limit order is refused, let
 * through with a warning, or not checked at all.
 */
export class ApproveSalesOrderUseCase {
  constructor(
    private readonly uow: UnitOfWork,
    private readonly orders: SalesOrderRepository,
    private readonly parties: PartyRepository,
    private readonly openItems: OpenItemRepository,
    private readonly companies: CompanyRepository,
    private readonly audit: AuditLogRepository,
    private readonly clock: Clock,
    private readonly ids: IdGenerator,
  ) {}

  async execute(
    companyId: string,
    id: string,
    actorId: string,
    ip: string | null,
  ): Promise<Result<SalesOrderApprovalView>> {
    const now = this.clock.now();
    return this.uow.transaction(async (tx) => {
      const row = await this.orders.findById(tx, companyId, id);
      if (!row) {
        return failWith<SalesOrderApprovalView>('SALES.ORDER_NOT_FOUND', 'Sales order not found', {
          id,
        });
      }
      const approved = row.order.approve({ actorId, now });
      if (!approved.ok) {
        return fail(approved.error);
      }

      const company = await this.companies.findById(tx, companyId);
      if (!company) {
        return failWith<SalesOrderApprovalView>('ORG.COMPANY_NOT_FOUND', 'Company not found');
      }
      const customer = await this.parties.findById(
        tx,
        companyId,
        row.order.snapshot.customerPartyId,
      );
      if (!customer) {
        return failWith<SalesOrderApprovalView>('PARTY.PARTY_NOT_FOUND', 'Customer not found');
      }

      const currency = row.order.snapshot.currency;
      const outstanding = await this.openItems.sumOutstanding(
        tx,
        companyId,
        row.order.snapshot.customerPartyId,
        'receivable',
        currency,
      );
      const credit = checkCredit({
        mode: company.creditCheckMode,
        outstanding,
        orderGross: row.order.snapshot.grossAmount,
        limit: customer.snapshot.creditLimit,
      });
      if (!credit.ok) {
        return fail(credit.error);
      }
      const assessment = credit.value;
      if (assessment.verdict === 'breach') {
        return failWith<SalesOrderApprovalView>(
          'SALES.CREDIT_LIMIT_EXCEEDED',
          'This order takes the customer past its credit limit',
          {
            customer: customer.snapshot.code,
            limit: assessment.limit.toStorageString(),
            outstanding: assessment.outstanding.toStorageString(),
            orderGross: assessment.orderGross.toStorageString(),
            exceededBy: assessment.exceededBy.toStorageString(),
            mode: assessment.mode,
          },
        );
      }

      const saved = await this.orders.update(tx, approved.value);
      if (!saved) {
        return failWith<SalesOrderApprovalView>(
          'SALES.VERSION_CONFLICT',
          'This order was changed by somebody else; reload and try again',
        );
      }

      const warning =
        assessment.verdict === 'warning'
          ? {
              outstanding: assessment.outstanding.toStorageString(),
              orderGross: assessment.orderGross.toStorageString(),
              limit: assessment.limit.toStorageString(),
              exposure: assessment.exposure.toStorageString(),
              exceededBy: assessment.exceededBy.toStorageString(),
              message: `${customer.snapshot.code} is ${assessment.exceededBy.toDisplayString(2)} ${currency} past its credit limit; the order was approved anyway.`,
            }
          : null;

      await this.audit.append(tx, {
        id: this.ids.next(),
        companyId,
        actorId,
        action: 'sales.order.approved',
        entityType: 'sales_order',
        entityId: id,
        before: { status: row.order.snapshot.status },
        after: {
          status: 'approved',
          creditCheck: warning ? 'warning' : 'ok',
          creditWarning: warning,
        },
        ip,
        createdAt: now,
      });

      const reloaded = await this.orders.findById(tx, companyId, id);
      if (!reloaded) {
        throw new Error('The sales order disappeared inside its own transaction');
      }
      return ok({ ...toSalesOrderView(reloaded), creditWarning: warning });
    });
  }
}

export class ListSalesOrdersUseCase {
  constructor(
    private readonly uow: UnitOfWork,
    private readonly orders: SalesOrderRepository,
  ) {}

  async execute(companyId: string, query: ListSalesOrdersQuery): Promise<SalesOrderView[]> {
    const rows = await this.uow.transaction((tx) =>
      this.orders.list(tx, companyId, {
        status: query.status,
        customerPartyId: query.customerPartyId,
        search: query.search,
        limit: query.limit,
      }),
    );
    return rows.map(toSalesOrderView);
  }
}

export class GetSalesOrderUseCase {
  constructor(
    private readonly uow: UnitOfWork,
    private readonly orders: SalesOrderRepository,
  ) {}

  async execute(companyId: string, id: string): Promise<Result<SalesOrderView>> {
    return this.uow.transaction(async (tx) => {
      const row = await this.orders.findById(tx, companyId, id);
      if (!row) {
        return failWith<SalesOrderView>('SALES.ORDER_NOT_FOUND', 'Sales order not found', { id });
      }
      return ok(toSalesOrderView(row));
    });
  }
}

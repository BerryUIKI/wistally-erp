import type {
  CreatePurchaseOrderRequest,
  ListPurchaseOrdersQuery,
  PurchaseOrderView,
  UpdatePurchaseOrderRequest,
} from '@wistally/contracts';
import type {
  AuditLogRepository,
  CompanyRepository,
  DocumentSequenceRepository,
  ItemRepository,
  PartyRepository,
  PurchaseOrder,
  PurchaseOrderLineInput,
  PurchaseOrderListRow,
  PurchaseOrderRepository,
  WarehouseRepository,
} from '@wistally/domain';
import { PurchaseOrder as PurchaseOrderModel, parseTaxRate } from '@wistally/domain';
import type { Clock, IdGenerator, Result, Tx, UnitOfWork } from '@wistally/kernel';
import { Money, Quantity, fail, failWith, ok } from '@wistally/kernel';

import { periodKeyOf } from '../accounting/journals.js';

export interface PurchaseOrderCommand {
  readonly companyId: string;
  readonly actorId: string;
  readonly ip: string | null;
}

export interface CreatePurchaseOrderInput
  extends CreatePurchaseOrderRequest,
    PurchaseOrderCommand {}
export interface UpdatePurchaseOrderInput extends UpdatePurchaseOrderRequest, PurchaseOrderCommand {
  readonly id: string;
}

export function toPurchaseOrderView(row: PurchaseOrderListRow): PurchaseOrderView {
  const props = row.order.snapshot;
  return {
    id: props.id,
    docNo: props.docNo,
    supplierPartyId: props.supplierPartyId,
    supplierCode: row.supplierCode,
    supplierName: row.supplierName,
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
      receivedQuantity: line.receivedQuantity.toStorageString(),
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

function auditSnapshot(order: PurchaseOrder): Record<string, unknown> {
  const props = order.snapshot;
  return {
    docNo: props.docNo,
    supplierPartyId: props.supplierPartyId,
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
  readonly lines: readonly PurchaseOrderLineInput[];
}

function parseLines(
  lines: readonly { itemId: string; quantity: string; unitPrice: string; taxRate: string }[],
  currency: string,
  ids: IdGenerator,
): Result<ParsedLines> {
  const parsed: PurchaseOrderLineInput[] = [];
  for (const line of lines) {
    let quantity: Quantity;
    let unitPrice: Money;
    try {
      quantity = Quantity.fromString(line.quantity);
      unitPrice = Money.fromString(line.unitPrice, currency);
    } catch {
      return failWith('PURCHASING.INVALID_LINE', 'Use numeric quantities and prices', {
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

export class CreatePurchaseOrderUseCase {
  constructor(
    private readonly uow: UnitOfWork,
    private readonly orders: PurchaseOrderRepository,
    private readonly parties: PartyRepository,
    private readonly warehouses: WarehouseRepository,
    private readonly items: ItemRepository,
    private readonly companies: CompanyRepository,
    private readonly sequences: DocumentSequenceRepository,
    private readonly audit: AuditLogRepository,
    private readonly clock: Clock,
    private readonly ids: IdGenerator,
  ) {}

  async execute(input: CreatePurchaseOrderInput): Promise<Result<PurchaseOrderView>> {
    const now = this.clock.now();
    return this.uow.transaction(async (tx) => {
      const company = await this.companies.findById(tx, input.companyId);
      if (!company) {
        return failWith<PurchaseOrderView>('ORG.COMPANY_NOT_FOUND', 'Company not found');
      }
      const currency = company.baseCurrency;

      const supplier = await this.parties.findById(tx, input.companyId, input.supplierPartyId);
      if (!supplier) {
        return failWith<PurchaseOrderView>('PARTY.PARTY_NOT_FOUND', 'Supplier not found', {
          id: input.supplierPartyId,
        });
      }
      if (!supplier.snapshot.roles.includes('supplier')) {
        return failWith<PurchaseOrderView>(
          'PURCHASING.SUPPLIER_ROLE_REQUIRED',
          'That party is not a supplier',
          { id: input.supplierPartyId },
        );
      }
      if (!supplier.snapshot.isActive) {
        return failWith<PurchaseOrderView>('PARTY.PARTY_INACTIVE', 'That supplier is inactive', {
          id: input.supplierPartyId,
        });
      }

      const warehouse = await this.warehouses.findById(tx, input.companyId, input.warehouseId);
      if (!warehouse) {
        return failWith<PurchaseOrderView>('INVENTORY.WAREHOUSE_NOT_FOUND', 'Warehouse not found', {
          id: input.warehouseId,
        });
      }
      if (!warehouse.snapshot.isActive) {
        return failWith<PurchaseOrderView>(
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
          return failWith<PurchaseOrderView>('INVENTORY.ITEM_NOT_FOUND', 'Item not found', {
            id: line.itemId,
          });
        }
        if (item.snapshot.itemType !== 'goods') {
          return failWith<PurchaseOrderView>(
            'INVENTORY.ITEM_NOT_STOCKABLE',
            'A purchase order line must be a goods item',
            { id: line.itemId },
          );
        }
        if (!item.snapshot.isActive) {
          return failWith<PurchaseOrderView>('INVENTORY.ITEM_INACTIVE', 'That item is inactive', {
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
        docType: 'purchase_order',
        periodKey: periodKeyOf(input.orderDate),
        prefix: 'PO',
        padding: 4,
      });

      const created = PurchaseOrderModel.create({
        id: this.ids.next(),
        companyId: input.companyId,
        docNo: docNo.docNo,
        supplierPartyId: input.supplierPartyId,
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
        action: 'purchasing.order.created',
        entityType: 'purchase_order',
        entityId: created.value.snapshot.id,
        before: null,
        after: auditSnapshot(created.value),
        ip: input.ip,
        createdAt: now,
      });

      return this.view(tx, input.companyId, created.value.snapshot.id);
    });
  }

  private async view(tx: Tx, companyId: string, id: string): Promise<Result<PurchaseOrderView>> {
    const row = await this.orders.findById(tx, companyId, id);
    if (!row) {
      throw new Error('The purchase order disappeared inside its own transaction');
    }
    return ok(toPurchaseOrderView(row));
  }
}

export class UpdatePurchaseOrderUseCase {
  constructor(
    private readonly uow: UnitOfWork,
    private readonly orders: PurchaseOrderRepository,
    private readonly parties: PartyRepository,
    private readonly warehouses: WarehouseRepository,
    private readonly items: ItemRepository,
    private readonly audit: AuditLogRepository,
    private readonly clock: Clock,
    private readonly ids: IdGenerator,
  ) {}

  async execute(input: UpdatePurchaseOrderInput): Promise<Result<PurchaseOrderView>> {
    const now = this.clock.now();
    return this.uow.transaction(async (tx) => {
      const row = await this.orders.findById(tx, input.companyId, input.id);
      if (!row) {
        return failWith<PurchaseOrderView>(
          'PURCHASING.ORDER_NOT_FOUND',
          'Purchase order not found',
          {
            id: input.id,
          },
        );
      }
      if (row.order.snapshot.status !== 'draft') {
        return failWith<PurchaseOrderView>(
          'PURCHASING.ORDER_NOT_DRAFT',
          'Only a draft order can be edited',
          { status: row.order.snapshot.status },
        );
      }

      const supplier = await this.parties.findById(tx, input.companyId, input.supplierPartyId);
      if (!supplier || !supplier.snapshot.roles.includes('supplier')) {
        return failWith<PurchaseOrderView>(
          'PURCHASING.SUPPLIER_ROLE_REQUIRED',
          'That party is not a supplier',
          { id: input.supplierPartyId },
        );
      }
      const warehouse = await this.warehouses.findById(tx, input.companyId, input.warehouseId);
      if (!warehouse || !warehouse.snapshot.isActive) {
        return failWith<PurchaseOrderView>(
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
          return failWith<PurchaseOrderView>(
            'INVENTORY.ITEM_NOT_STOCKABLE',
            'A purchase order line must be an existing goods item',
            { id: line.itemId },
          );
        }
      }

      const parsed = parseLines(input.lines, row.order.snapshot.currency, this.ids);
      if (!parsed.ok) {
        return fail(parsed.error);
      }

      const edited = row.order.updateDraft({
        supplierPartyId: input.supplierPartyId,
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
        return failWith<PurchaseOrderView>(
          'PURCHASING.VERSION_CONFLICT',
          'This order was changed by somebody else; reload and try again',
        );
      }
      await this.audit.append(tx, {
        id: this.ids.next(),
        companyId: input.companyId,
        actorId: input.actorId,
        action: 'purchasing.order.updated',
        entityType: 'purchase_order',
        entityId: input.id,
        before: auditSnapshot(row.order),
        after: auditSnapshot(edited.value),
        ip: input.ip,
        createdAt: now,
      });

      const reloaded = await this.orders.findById(tx, input.companyId, input.id);
      if (!reloaded) {
        throw new Error('The purchase order disappeared inside its own transaction');
      }
      return ok(toPurchaseOrderView(reloaded));
    });
  }
}

/** Submit, approve and cancel differ only in which transition they ask for. */
abstract class PurchaseOrderActionUseCase {
  constructor(
    protected readonly uow: UnitOfWork,
    protected readonly orders: PurchaseOrderRepository,
    protected readonly audit: AuditLogRepository,
    protected readonly clock: Clock,
    protected readonly ids: IdGenerator,
  ) {}

  protected abstract readonly action: string;
  protected abstract transition(
    order: PurchaseOrder,
    input: { actorId: string; now: Date },
  ): Result<PurchaseOrder>;

  async execute(
    companyId: string,
    id: string,
    actorId: string,
    ip: string | null,
  ): Promise<Result<PurchaseOrderView>> {
    const now = this.clock.now();
    return this.uow.transaction(async (tx) => {
      const row = await this.orders.findById(tx, companyId, id);
      if (!row) {
        return failWith<PurchaseOrderView>(
          'PURCHASING.ORDER_NOT_FOUND',
          'Purchase order not found',
          {
            id,
          },
        );
      }
      const moved = this.transition(row.order, { actorId, now });
      if (!moved.ok) {
        return fail(moved.error);
      }
      const saved = await this.orders.update(tx, moved.value);
      if (!saved) {
        return failWith<PurchaseOrderView>(
          'PURCHASING.VERSION_CONFLICT',
          'This order was changed by somebody else; reload and try again',
        );
      }
      await this.audit.append(tx, {
        id: this.ids.next(),
        companyId,
        actorId,
        action: this.action,
        entityType: 'purchase_order',
        entityId: id,
        before: { status: row.order.snapshot.status },
        after: { status: moved.value.snapshot.status },
        ip,
        createdAt: now,
      });

      const reloaded = await this.orders.findById(tx, companyId, id);
      if (!reloaded) {
        throw new Error('The purchase order disappeared inside its own transaction');
      }
      return ok(toPurchaseOrderView(reloaded));
    });
  }
}

export class SubmitPurchaseOrderUseCase extends PurchaseOrderActionUseCase {
  protected readonly action = 'purchasing.order.submitted';
  protected transition(order: PurchaseOrder, input: { actorId: string; now: Date }) {
    return order.submit(input);
  }
}

export class ApprovePurchaseOrderUseCase extends PurchaseOrderActionUseCase {
  protected readonly action = 'purchasing.order.approved';
  protected transition(order: PurchaseOrder, input: { actorId: string; now: Date }) {
    return order.approve(input);
  }
}

export class CancelPurchaseOrderUseCase extends PurchaseOrderActionUseCase {
  protected readonly action = 'purchasing.order.cancelled';
  protected transition(order: PurchaseOrder, input: { actorId: string; now: Date }) {
    return order.cancel(input);
  }
}

export class ListPurchaseOrdersUseCase {
  constructor(
    private readonly uow: UnitOfWork,
    private readonly orders: PurchaseOrderRepository,
  ) {}

  async execute(companyId: string, query: ListPurchaseOrdersQuery): Promise<PurchaseOrderView[]> {
    const rows = await this.uow.transaction((tx) =>
      this.orders.list(tx, companyId, {
        status: query.status,
        supplierPartyId: query.supplierPartyId,
        search: query.search,
        limit: query.limit,
      }),
    );
    return rows.map(toPurchaseOrderView);
  }
}

export class GetPurchaseOrderUseCase {
  constructor(
    private readonly uow: UnitOfWork,
    private readonly orders: PurchaseOrderRepository,
  ) {}

  async execute(companyId: string, id: string): Promise<Result<PurchaseOrderView>> {
    return this.uow.transaction(async (tx) => {
      const row = await this.orders.findById(tx, companyId, id);
      if (!row) {
        return failWith<PurchaseOrderView>(
          'PURCHASING.ORDER_NOT_FOUND',
          'Purchase order not found',
          {
            id,
          },
        );
      }
      return ok(toPurchaseOrderView(row));
    });
  }
}

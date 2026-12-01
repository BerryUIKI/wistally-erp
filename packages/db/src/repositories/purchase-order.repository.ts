import type {
  DocumentStatus,
  ListPurchaseOrdersFilter,
  PurchaseOrder,
  PurchaseOrderLineProps,
  PurchaseOrderLineRow,
  PurchaseOrderListRow,
  PurchaseOrderRepository,
} from '@wistally/domain';
import { PurchaseOrder as PurchaseOrderModel } from '@wistally/domain';
import type { Tx } from '@wistally/kernel';
import { Money, Quantity } from '@wistally/kernel';
import { type SQL, and, asc, desc, eq, inArray, like, or } from 'drizzle-orm';

import type { Database } from '../client.js';
import { items, uoms } from '../schema/catalog.js';
import { warehouses } from '../schema/org.js';
import { parties } from '../schema/party.js';
import { purchaseOrderLines, purchaseOrders } from '../schema/purchasing.js';
import { asDb } from './tx.js';

type OrderRow = typeof purchaseOrders.$inferSelect;
type LineRow = typeof purchaseOrderLines.$inferSelect;

type LabeledLineRow = LineRow & {
  readonly itemSku: string;
  readonly itemName: string;
  readonly baseUomCode: string;
  readonly currency: string;
};

function toLineProps(row: LineRow, currency: string): PurchaseOrderLineProps {
  return {
    id: row.id,
    purchaseOrderId: row.purchaseOrderId,
    lineNo: row.lineNo,
    itemId: row.itemId,
    quantity: Quantity.fromString(row.quantity),
    unitPrice: Money.fromString(row.unitPrice, currency),
    taxRate: Quantity.fromString(row.taxRate),
    netAmount: Money.fromString(row.netAmount, currency),
    taxAmount: Money.fromString(row.taxAmount, currency),
    grossAmount: Money.fromString(row.grossAmount, currency),
    receivedQuantity: Quantity.fromString(row.receivedQty),
  };
}

function toLineRow(row: LabeledLineRow): PurchaseOrderLineRow {
  return {
    line: toLineProps(row, row.currency),
    itemSku: row.itemSku,
    itemName: row.itemName,
    baseUomCode: row.baseUomCode,
  };
}

function toOrder(row: OrderRow, lines: readonly PurchaseOrderLineProps[]): PurchaseOrder {
  return PurchaseOrderModel.rehydrate({
    id: row.id,
    companyId: row.companyId,
    docNo: row.docNo,
    supplierPartyId: row.supplierPartyId,
    warehouseId: row.warehouseId,
    orderDate: row.orderDate,
    expectedDate: row.expectedDate,
    status: row.status as DocumentStatus,
    currency: row.currency,
    netAmount: Money.fromString(row.netAmount, row.currency),
    taxAmount: Money.fromString(row.taxAmount, row.currency),
    grossAmount: Money.fromString(row.grossAmount, row.currency),
    note: row.note,
    lines,
    approvedAt: row.approvedAt,
    approvedBy: row.approvedBy,
    createdAt: row.createdAt,
    createdBy: row.createdBy,
    updatedAt: row.updatedAt,
    updatedBy: row.updatedBy,
    version: row.version,
  });
}

function lineValues(order: PurchaseOrder) {
  const props = order.snapshot;
  return props.lines.map((line) => ({
    id: line.id,
    companyId: props.companyId,
    purchaseOrderId: props.id,
    itemId: line.itemId,
    lineNo: line.lineNo,
    quantity: line.quantity.toStorageString(),
    unitPrice: line.unitPrice.toStorageString(),
    taxRate: line.taxRate.toStorageString(),
    netAmount: line.netAmount.toStorageString(),
    taxAmount: line.taxAmount.toStorageString(),
    grossAmount: line.grossAmount.toStorageString(),
    receivedQty: line.receivedQuantity.toStorageString(),
  }));
}

function headerValues(order: PurchaseOrder) {
  const props = order.snapshot;
  return {
    supplierPartyId: props.supplierPartyId,
    warehouseId: props.warehouseId,
    orderDate: props.orderDate,
    expectedDate: props.expectedDate,
    status: props.status,
    currency: props.currency,
    netAmount: props.netAmount.toStorageString(),
    taxAmount: props.taxAmount.toStorageString(),
    grossAmount: props.grossAmount.toStorageString(),
    note: props.note,
    approvedAt: props.approvedAt,
    approvedBy: props.approvedBy,
    updatedAt: props.updatedAt,
    updatedBy: props.updatedBy,
    version: props.version,
  };
}

async function labeledLines(
  db: Database,
  companyId: string,
  orderIds: readonly string[],
): Promise<Map<string, PurchaseOrderLineRow[]>> {
  const byOrder = new Map<string, PurchaseOrderLineRow[]>();
  if (orderIds.length === 0) {
    return byOrder;
  }
  const rows: LabeledLineRow[] = await db
    .select({
      id: purchaseOrderLines.id,
      companyId: purchaseOrderLines.companyId,
      purchaseOrderId: purchaseOrderLines.purchaseOrderId,
      itemId: purchaseOrderLines.itemId,
      lineNo: purchaseOrderLines.lineNo,
      quantity: purchaseOrderLines.quantity,
      unitPrice: purchaseOrderLines.unitPrice,
      taxRate: purchaseOrderLines.taxRate,
      netAmount: purchaseOrderLines.netAmount,
      taxAmount: purchaseOrderLines.taxAmount,
      grossAmount: purchaseOrderLines.grossAmount,
      receivedQty: purchaseOrderLines.receivedQty,
      itemSku: items.sku,
      itemName: items.name,
      baseUomCode: uoms.code,
      currency: purchaseOrders.currency,
    })
    .from(purchaseOrderLines)
    .innerJoin(items, eq(items.id, purchaseOrderLines.itemId))
    .innerJoin(uoms, eq(uoms.id, items.baseUomId))
    .innerJoin(purchaseOrders, eq(purchaseOrders.id, purchaseOrderLines.purchaseOrderId))
    .where(
      and(
        eq(purchaseOrderLines.companyId, companyId),
        inArray(purchaseOrderLines.purchaseOrderId, [...orderIds]),
      ),
    )
    .orderBy(asc(purchaseOrderLines.purchaseOrderId), asc(purchaseOrderLines.lineNo));

  for (const row of rows) {
    const lineRow = toLineRow(row);
    const list = byOrder.get(row.purchaseOrderId);
    if (list) {
      list.push(lineRow);
    } else {
      byOrder.set(row.purchaseOrderId, [lineRow]);
    }
  }
  return byOrder;
}

async function loadOrders(
  db: Database,
  companyId: string,
  conditions: readonly SQL[],
  limit: number,
): Promise<PurchaseOrderListRow[]> {
  const headers = await db
    .select({
      order: purchaseOrders,
      supplierCode: parties.code,
      supplierName: parties.name,
      warehouseCode: warehouses.code,
      warehouseName: warehouses.name,
    })
    .from(purchaseOrders)
    .innerJoin(parties, eq(parties.id, purchaseOrders.supplierPartyId))
    .innerJoin(warehouses, eq(warehouses.id, purchaseOrders.warehouseId))
    .where(and(...conditions))
    .orderBy(
      desc(purchaseOrders.orderDate),
      desc(purchaseOrders.createdAt),
      desc(purchaseOrders.id),
    )
    .limit(limit);
  if (headers.length === 0) {
    return [];
  }

  const lines = await labeledLines(
    db,
    companyId,
    headers.map((header) => header.order.id),
  );
  return headers.map((header) => {
    const lineRows = lines.get(header.order.id) ?? [];
    return {
      order: toOrder(
        header.order,
        lineRows.map((row) => row.line),
      ),
      supplierCode: header.supplierCode,
      supplierName: header.supplierName,
      warehouseCode: header.warehouseCode,
      warehouseName: header.warehouseName,
      lines: lineRows,
    };
  });
}

/**
 * Purchasing persistence.
 *
 * The draft-edit path replaces the lines; every other write touches the rows in
 * place, because a posted order's lines are referenced by goods receipts.
 */
export class DrizzlePurchaseOrderRepository implements PurchaseOrderRepository {
  async insert(tx: Tx, order: PurchaseOrder): Promise<void> {
    const db = asDb(tx);
    const props = order.snapshot;
    await db.insert(purchaseOrders).values({
      id: props.id,
      companyId: props.companyId,
      docNo: props.docNo,
      ...headerValues(order),
      createdAt: props.createdAt,
      createdBy: props.createdBy,
    });
    if (props.lines.length > 0) {
      await db.insert(purchaseOrderLines).values(lineValues(order));
    }
  }

  async update(tx: Tx, order: PurchaseOrder): Promise<boolean> {
    const db = asDb(tx);
    const props = order.snapshot;
    const [result] = await db
      .update(purchaseOrders)
      .set(headerValues(order))
      .where(
        and(
          eq(purchaseOrders.id, props.id),
          eq(purchaseOrders.companyId, props.companyId),
          eq(purchaseOrders.version, props.version - 1),
        ),
      );
    if (result.affectedRows === 0) {
      return false;
    }
    for (const line of props.lines) {
      await db
        .update(purchaseOrderLines)
        .set({ receivedQty: line.receivedQuantity.toStorageString() })
        .where(eq(purchaseOrderLines.id, line.id));
    }
    return true;
  }

  async replaceDraft(tx: Tx, order: PurchaseOrder): Promise<boolean> {
    const db = asDb(tx);
    const props = order.snapshot;
    const [result] = await db
      .update(purchaseOrders)
      .set(headerValues(order))
      .where(
        and(
          eq(purchaseOrders.id, props.id),
          eq(purchaseOrders.companyId, props.companyId),
          eq(purchaseOrders.version, props.version - 1),
        ),
      );
    if (result.affectedRows === 0) {
      return false;
    }
    await db.delete(purchaseOrderLines).where(eq(purchaseOrderLines.purchaseOrderId, props.id));
    await db.insert(purchaseOrderLines).values(lineValues(order));
    return true;
  }

  async lockById(tx: Tx, companyId: string, id: string): Promise<PurchaseOrder | null> {
    const db = asDb(tx);
    const rows = await db
      .select()
      .from(purchaseOrders)
      .where(and(eq(purchaseOrders.companyId, companyId), eq(purchaseOrders.id, id)))
      .for('update');
    const row = rows[0];
    if (!row) {
      return null;
    }
    const lines = await db
      .select()
      .from(purchaseOrderLines)
      .where(eq(purchaseOrderLines.purchaseOrderId, id))
      .orderBy(asc(purchaseOrderLines.lineNo));
    return toOrder(
      row,
      lines.map((line) => toLineProps(line, row.currency)),
    );
  }

  async findById(tx: Tx, companyId: string, id: string): Promise<PurchaseOrderListRow | null> {
    const rows = await loadOrders(
      asDb(tx),
      companyId,
      [eq(purchaseOrders.companyId, companyId), eq(purchaseOrders.id, id)],
      1,
    );
    return rows[0] ?? null;
  }

  async list(
    tx: Tx,
    companyId: string,
    filter: ListPurchaseOrdersFilter,
  ): Promise<PurchaseOrderListRow[]> {
    const conditions: SQL[] = [eq(purchaseOrders.companyId, companyId)];
    if (filter.status) {
      conditions.push(eq(purchaseOrders.status, filter.status));
    }
    if (filter.supplierPartyId) {
      conditions.push(eq(purchaseOrders.supplierPartyId, filter.supplierPartyId));
    }
    if (filter.search) {
      const term = `%${filter.search}%`;
      const search = or(like(purchaseOrders.docNo, term), like(parties.name, term));
      if (search) {
        conditions.push(search);
      }
    }
    return loadOrders(asDb(tx), companyId, conditions, filter.limit);
  }
}

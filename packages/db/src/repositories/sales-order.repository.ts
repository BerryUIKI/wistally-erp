import type {
  DocumentStatus,
  ListSalesOrdersFilter,
  SalesOrder,
  SalesOrderLineProps,
  SalesOrderLineRow,
  SalesOrderListRow,
  SalesOrderRepository,
} from '@wistally/domain';
import { SalesOrder as SalesOrderModel } from '@wistally/domain';
import type { Tx } from '@wistally/kernel';
import { Money, Quantity } from '@wistally/kernel';
import { type SQL, and, asc, desc, eq, inArray, like, or } from 'drizzle-orm';

import type { Database } from '../client.js';
import { items, uoms } from '../schema/catalog.js';
import { warehouses } from '../schema/org.js';
import { parties } from '../schema/party.js';
import { salesOrderLines, salesOrders } from '../schema/sales.js';
import { asDb } from './tx.js';

type OrderRow = typeof salesOrders.$inferSelect;
type LineRow = typeof salesOrderLines.$inferSelect;

type LabeledLineRow = LineRow & {
  readonly itemSku: string;
  readonly itemName: string;
  readonly baseUomCode: string;
  readonly currency: string;
};

function toLineProps(row: LineRow, currency: string): SalesOrderLineProps {
  return {
    id: row.id,
    salesOrderId: row.salesOrderId,
    lineNo: row.lineNo,
    itemId: row.itemId,
    quantity: Quantity.fromString(row.quantity),
    unitPrice: Money.fromString(row.unitPrice, currency),
    taxRate: Quantity.fromString(row.taxRate),
    netAmount: Money.fromString(row.netAmount, currency),
    taxAmount: Money.fromString(row.taxAmount, currency),
    grossAmount: Money.fromString(row.grossAmount, currency),
    deliveredQuantity: Quantity.fromString(row.deliveredQty),
  };
}

function toLineRow(row: LabeledLineRow): SalesOrderLineRow {
  return {
    line: toLineProps(row, row.currency),
    itemSku: row.itemSku,
    itemName: row.itemName,
    baseUomCode: row.baseUomCode,
  };
}

function toOrder(row: OrderRow, lines: readonly SalesOrderLineProps[]): SalesOrder {
  return SalesOrderModel.rehydrate({
    id: row.id,
    companyId: row.companyId,
    docNo: row.docNo,
    customerPartyId: row.customerPartyId,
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

function lineValues(order: SalesOrder) {
  const props = order.snapshot;
  return props.lines.map((line) => ({
    id: line.id,
    companyId: props.companyId,
    salesOrderId: props.id,
    itemId: line.itemId,
    lineNo: line.lineNo,
    quantity: line.quantity.toStorageString(),
    unitPrice: line.unitPrice.toStorageString(),
    taxRate: line.taxRate.toStorageString(),
    netAmount: line.netAmount.toStorageString(),
    taxAmount: line.taxAmount.toStorageString(),
    grossAmount: line.grossAmount.toStorageString(),
    deliveredQty: line.deliveredQuantity.toStorageString(),
  }));
}

function headerValues(order: SalesOrder) {
  const props = order.snapshot;
  return {
    customerPartyId: props.customerPartyId,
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
): Promise<Map<string, SalesOrderLineRow[]>> {
  const byOrder = new Map<string, SalesOrderLineRow[]>();
  if (orderIds.length === 0) {
    return byOrder;
  }
  const rows: LabeledLineRow[] = await db
    .select({
      id: salesOrderLines.id,
      companyId: salesOrderLines.companyId,
      salesOrderId: salesOrderLines.salesOrderId,
      itemId: salesOrderLines.itemId,
      lineNo: salesOrderLines.lineNo,
      quantity: salesOrderLines.quantity,
      unitPrice: salesOrderLines.unitPrice,
      taxRate: salesOrderLines.taxRate,
      netAmount: salesOrderLines.netAmount,
      taxAmount: salesOrderLines.taxAmount,
      grossAmount: salesOrderLines.grossAmount,
      deliveredQty: salesOrderLines.deliveredQty,
      itemSku: items.sku,
      itemName: items.name,
      baseUomCode: uoms.code,
      currency: salesOrders.currency,
    })
    .from(salesOrderLines)
    .innerJoin(items, eq(items.id, salesOrderLines.itemId))
    .innerJoin(uoms, eq(uoms.id, items.baseUomId))
    .innerJoin(salesOrders, eq(salesOrders.id, salesOrderLines.salesOrderId))
    .where(
      and(
        eq(salesOrderLines.companyId, companyId),
        inArray(salesOrderLines.salesOrderId, [...orderIds]),
      ),
    )
    .orderBy(asc(salesOrderLines.salesOrderId), asc(salesOrderLines.lineNo));

  for (const row of rows) {
    const lineRow = toLineRow(row);
    const list = byOrder.get(row.salesOrderId);
    if (list) {
      list.push(lineRow);
    } else {
      byOrder.set(row.salesOrderId, [lineRow]);
    }
  }
  return byOrder;
}

async function loadOrders(
  db: Database,
  companyId: string,
  conditions: readonly SQL[],
  limit: number,
): Promise<SalesOrderListRow[]> {
  const headers = await db
    .select({
      order: salesOrders,
      customerCode: parties.code,
      customerName: parties.name,
      warehouseCode: warehouses.code,
      warehouseName: warehouses.name,
    })
    .from(salesOrders)
    .innerJoin(parties, eq(parties.id, salesOrders.customerPartyId))
    .innerJoin(warehouses, eq(warehouses.id, salesOrders.warehouseId))
    .where(and(...conditions))
    .orderBy(desc(salesOrders.orderDate), desc(salesOrders.createdAt), desc(salesOrders.id))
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
      customerCode: header.customerCode,
      customerName: header.customerName,
      warehouseCode: header.warehouseCode,
      warehouseName: header.warehouseName,
      lines: lineRows,
    };
  });
}

/**
 * Sales order persistence.
 *
 * The draft-edit path replaces the lines; every other write touches the rows in
 * place, because an approved order's lines are referenced by deliveries.
 */
export class DrizzleSalesOrderRepository implements SalesOrderRepository {
  async insert(tx: Tx, order: SalesOrder): Promise<void> {
    const db = asDb(tx);
    const props = order.snapshot;
    await db.insert(salesOrders).values({
      id: props.id,
      companyId: props.companyId,
      docNo: props.docNo,
      ...headerValues(order),
      createdAt: props.createdAt,
      createdBy: props.createdBy,
    });
    if (props.lines.length > 0) {
      await db.insert(salesOrderLines).values(lineValues(order));
    }
  }

  async update(tx: Tx, order: SalesOrder): Promise<boolean> {
    const db = asDb(tx);
    const props = order.snapshot;
    const [result] = await db
      .update(salesOrders)
      .set(headerValues(order))
      .where(
        and(
          eq(salesOrders.id, props.id),
          eq(salesOrders.companyId, props.companyId),
          eq(salesOrders.version, props.version - 1),
        ),
      );
    if (result.affectedRows === 0) {
      return false;
    }
    for (const line of props.lines) {
      await db
        .update(salesOrderLines)
        .set({ deliveredQty: line.deliveredQuantity.toStorageString() })
        .where(eq(salesOrderLines.id, line.id));
    }
    return true;
  }

  async replaceDraft(tx: Tx, order: SalesOrder): Promise<boolean> {
    const db = asDb(tx);
    const props = order.snapshot;
    const [result] = await db
      .update(salesOrders)
      .set(headerValues(order))
      .where(
        and(
          eq(salesOrders.id, props.id),
          eq(salesOrders.companyId, props.companyId),
          eq(salesOrders.version, props.version - 1),
        ),
      );
    if (result.affectedRows === 0) {
      return false;
    }
    await db.delete(salesOrderLines).where(eq(salesOrderLines.salesOrderId, props.id));
    await db.insert(salesOrderLines).values(lineValues(order));
    return true;
  }

  async lockById(tx: Tx, companyId: string, id: string): Promise<SalesOrder | null> {
    const db = asDb(tx);
    const rows = await db
      .select()
      .from(salesOrders)
      .where(and(eq(salesOrders.companyId, companyId), eq(salesOrders.id, id)))
      .for('update');
    const row = rows[0];
    if (!row) {
      return null;
    }
    const lines = await db
      .select()
      .from(salesOrderLines)
      .where(eq(salesOrderLines.salesOrderId, id))
      .orderBy(asc(salesOrderLines.lineNo));
    return toOrder(
      row,
      lines.map((line) => toLineProps(line, row.currency)),
    );
  }

  async findById(tx: Tx, companyId: string, id: string): Promise<SalesOrderListRow | null> {
    const rows = await loadOrders(
      asDb(tx),
      companyId,
      [eq(salesOrders.companyId, companyId), eq(salesOrders.id, id)],
      1,
    );
    return rows[0] ?? null;
  }

  async list(
    tx: Tx,
    companyId: string,
    filter: ListSalesOrdersFilter,
  ): Promise<SalesOrderListRow[]> {
    const conditions: SQL[] = [eq(salesOrders.companyId, companyId)];
    if (filter.status) {
      conditions.push(eq(salesOrders.status, filter.status));
    }
    if (filter.customerPartyId) {
      conditions.push(eq(salesOrders.customerPartyId, filter.customerPartyId));
    }
    if (filter.search) {
      const term = `%${filter.search}%`;
      const search = or(like(salesOrders.docNo, term), like(parties.name, term));
      if (search) {
        conditions.push(search);
      }
    }
    return loadOrders(asDb(tx), companyId, conditions, filter.limit);
  }
}

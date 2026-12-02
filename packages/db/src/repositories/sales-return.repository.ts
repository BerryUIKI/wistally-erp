import type {
  DocumentStatus,
  ListSalesReturnsFilter,
  SalesReturn,
  SalesReturnLineProps,
  SalesReturnLineRow,
  SalesReturnListRow,
  SalesReturnRepository,
} from '@wistally/domain';
import { SalesReturn as SalesReturnModel } from '@wistally/domain';
import type { Tx } from '@wistally/kernel';
import { Money, Quantity } from '@wistally/kernel';
import { type SQL, and, asc, desc, eq, inArray } from 'drizzle-orm';

import type { Database } from '../client.js';
import { items, uoms } from '../schema/catalog.js';
import { warehouses } from '../schema/org.js';
import { parties } from '../schema/party.js';
import { deliveries, salesOrders, salesReturnLines, salesReturns } from '../schema/sales.js';
import { asDb } from './tx.js';

type ReturnRow = typeof salesReturns.$inferSelect;
type LineRow = typeof salesReturnLines.$inferSelect;

type LabeledLineRow = LineRow & {
  readonly itemSku: string;
  readonly itemName: string;
  readonly baseUomCode: string;
  readonly currency: string;
};

function toLineProps(row: LineRow, currency: string): SalesReturnLineProps {
  return {
    id: row.id,
    salesReturnId: row.salesReturnId,
    lineNo: row.lineNo,
    deliveryLineId: row.deliveryLineId,
    salesOrderLineId: row.salesOrderLineId,
    itemId: row.itemId,
    quantity: Quantity.fromString(row.quantity),
    unitPrice: Money.fromString(row.unitPrice, currency),
    taxRate: Quantity.fromString(row.taxRate),
    netAmount: Money.fromString(row.netAmount, currency),
    taxAmount: Money.fromString(row.taxAmount, currency),
    grossAmount: Money.fromString(row.grossAmount, currency),
  };
}

function toLineRow(row: LabeledLineRow): SalesReturnLineRow {
  return {
    line: toLineProps(row, row.currency),
    itemSku: row.itemSku,
    itemName: row.itemName,
    baseUomCode: row.baseUomCode,
  };
}

function toReturn(row: ReturnRow, lines: readonly SalesReturnLineProps[]): SalesReturn {
  return SalesReturnModel.rehydrate({
    id: row.id,
    companyId: row.companyId,
    docNo: row.docNo,
    deliveryId: row.deliveryId,
    salesOrderId: row.salesOrderId,
    customerPartyId: row.customerPartyId,
    warehouseId: row.warehouseId,
    returnDate: row.returnDate,
    status: row.status as DocumentStatus,
    currency: row.currency,
    netAmount: Money.fromString(row.netAmount, row.currency),
    taxAmount: Money.fromString(row.taxAmount, row.currency),
    grossAmount: Money.fromString(row.grossAmount, row.currency),
    note: row.note,
    lines,
    postedAt: row.postedAt,
    postedBy: row.postedBy,
    createdAt: row.createdAt,
    createdBy: row.createdBy,
    updatedAt: row.updatedAt,
    updatedBy: row.updatedBy,
    version: row.version,
  });
}

function lineValues(salesReturn: SalesReturn) {
  const props = salesReturn.snapshot;
  return props.lines.map((line) => ({
    id: line.id,
    companyId: props.companyId,
    salesReturnId: props.id,
    deliveryLineId: line.deliveryLineId,
    salesOrderLineId: line.salesOrderLineId,
    itemId: line.itemId,
    lineNo: line.lineNo,
    quantity: line.quantity.toStorageString(),
    unitPrice: line.unitPrice.toStorageString(),
    taxRate: line.taxRate.toStorageString(),
    netAmount: line.netAmount.toStorageString(),
    taxAmount: line.taxAmount.toStorageString(),
    grossAmount: line.grossAmount.toStorageString(),
  }));
}

function headerValues(salesReturn: SalesReturn) {
  const props = salesReturn.snapshot;
  return {
    status: props.status,
    netAmount: props.netAmount.toStorageString(),
    taxAmount: props.taxAmount.toStorageString(),
    grossAmount: props.grossAmount.toStorageString(),
    note: props.note,
    postedAt: props.postedAt,
    postedBy: props.postedBy,
    updatedAt: props.updatedAt,
    updatedBy: props.updatedBy,
    version: props.version,
  };
}

async function labeledLines(
  db: Database,
  companyId: string,
  returnIds: readonly string[],
): Promise<Map<string, SalesReturnLineRow[]>> {
  const byReturn = new Map<string, SalesReturnLineRow[]>();
  if (returnIds.length === 0) {
    return byReturn;
  }
  const rows: LabeledLineRow[] = await db
    .select({
      id: salesReturnLines.id,
      companyId: salesReturnLines.companyId,
      salesReturnId: salesReturnLines.salesReturnId,
      deliveryLineId: salesReturnLines.deliveryLineId,
      salesOrderLineId: salesReturnLines.salesOrderLineId,
      itemId: salesReturnLines.itemId,
      lineNo: salesReturnLines.lineNo,
      quantity: salesReturnLines.quantity,
      unitPrice: salesReturnLines.unitPrice,
      taxRate: salesReturnLines.taxRate,
      netAmount: salesReturnLines.netAmount,
      taxAmount: salesReturnLines.taxAmount,
      grossAmount: salesReturnLines.grossAmount,
      itemSku: items.sku,
      itemName: items.name,
      baseUomCode: uoms.code,
      currency: salesReturns.currency,
    })
    .from(salesReturnLines)
    .innerJoin(items, eq(items.id, salesReturnLines.itemId))
    .innerJoin(uoms, eq(uoms.id, items.baseUomId))
    .innerJoin(salesReturns, eq(salesReturns.id, salesReturnLines.salesReturnId))
    .where(
      and(
        eq(salesReturnLines.companyId, companyId),
        inArray(salesReturnLines.salesReturnId, [...returnIds]),
      ),
    )
    .orderBy(asc(salesReturnLines.salesReturnId), asc(salesReturnLines.lineNo));

  for (const row of rows) {
    const lineRow = toLineRow(row);
    const list = byReturn.get(row.salesReturnId);
    if (list) {
      list.push(lineRow);
    } else {
      byReturn.set(row.salesReturnId, [lineRow]);
    }
  }
  return byReturn;
}

async function loadReturns(
  db: Database,
  companyId: string,
  conditions: readonly SQL[],
  limit: number,
): Promise<SalesReturnListRow[]> {
  const headers = await db
    .select({
      salesReturn: salesReturns,
      deliveryDocNo: deliveries.docNo,
      orderDocNo: salesOrders.docNo,
      customerCode: parties.code,
      customerName: parties.name,
      warehouseCode: warehouses.code,
      warehouseName: warehouses.name,
    })
    .from(salesReturns)
    .innerJoin(deliveries, eq(deliveries.id, salesReturns.deliveryId))
    .innerJoin(salesOrders, eq(salesOrders.id, salesReturns.salesOrderId))
    .innerJoin(parties, eq(parties.id, salesReturns.customerPartyId))
    .innerJoin(warehouses, eq(warehouses.id, salesReturns.warehouseId))
    .where(and(...conditions))
    .orderBy(desc(salesReturns.returnDate), desc(salesReturns.createdAt), desc(salesReturns.id))
    .limit(limit);
  if (headers.length === 0) {
    return [];
  }

  const lines = await labeledLines(
    db,
    companyId,
    headers.map((header) => header.salesReturn.id),
  );
  return headers.map((header) => {
    const lineRows = lines.get(header.salesReturn.id) ?? [];
    return {
      salesReturn: toReturn(
        header.salesReturn,
        lineRows.map((row) => row.line),
      ),
      deliveryDocNo: header.deliveryDocNo,
      orderDocNo: header.orderDocNo,
      customerCode: header.customerCode,
      customerName: header.customerName,
      warehouseCode: header.warehouseCode,
      warehouseName: header.warehouseName,
      lines: lineRows,
    };
  });
}

export class DrizzleSalesReturnRepository implements SalesReturnRepository {
  async insert(tx: Tx, salesReturn: SalesReturn): Promise<void> {
    const db = asDb(tx);
    const props = salesReturn.snapshot;
    await db.insert(salesReturns).values({
      id: props.id,
      companyId: props.companyId,
      docNo: props.docNo,
      deliveryId: props.deliveryId,
      salesOrderId: props.salesOrderId,
      customerPartyId: props.customerPartyId,
      warehouseId: props.warehouseId,
      returnDate: props.returnDate,
      currency: props.currency,
      ...headerValues(salesReturn),
      createdAt: props.createdAt,
      createdBy: props.createdBy,
    });
    await db.insert(salesReturnLines).values(lineValues(salesReturn));
  }

  async update(tx: Tx, salesReturn: SalesReturn): Promise<boolean> {
    const props = salesReturn.snapshot;
    const [result] = await asDb(tx)
      .update(salesReturns)
      .set(headerValues(salesReturn))
      .where(
        and(
          eq(salesReturns.id, props.id),
          eq(salesReturns.companyId, props.companyId),
          eq(salesReturns.version, props.version - 1),
        ),
      );
    return result.affectedRows > 0;
  }

  async findById(tx: Tx, companyId: string, id: string): Promise<SalesReturnListRow | null> {
    const rows = await loadReturns(
      asDb(tx),
      companyId,
      [eq(salesReturns.companyId, companyId), eq(salesReturns.id, id)],
      1,
    );
    return rows[0] ?? null;
  }

  async list(
    tx: Tx,
    companyId: string,
    filter: ListSalesReturnsFilter,
  ): Promise<SalesReturnListRow[]> {
    const conditions: SQL[] = [eq(salesReturns.companyId, companyId)];
    if (filter.status) {
      conditions.push(eq(salesReturns.status, filter.status));
    }
    if (filter.deliveryId) {
      conditions.push(eq(salesReturns.deliveryId, filter.deliveryId));
    }
    if (filter.customerPartyId) {
      conditions.push(eq(salesReturns.customerPartyId, filter.customerPartyId));
    }
    return loadReturns(asDb(tx), companyId, conditions, filter.limit);
  }
}

import type {
  DocumentStatus,
  ListPurchaseReturnsFilter,
  PurchaseReturn,
  PurchaseReturnLineProps,
  PurchaseReturnLineRow,
  PurchaseReturnListRow,
  PurchaseReturnRepository,
} from '@wistally/domain';
import { PurchaseReturn as PurchaseReturnModel } from '@wistally/domain';
import type { Tx } from '@wistally/kernel';
import { Money, Quantity } from '@wistally/kernel';
import { type SQL, and, asc, desc, eq, inArray } from 'drizzle-orm';

import type { Database } from '../client.js';
import { items, uoms } from '../schema/catalog.js';
import { warehouses } from '../schema/org.js';
import { parties } from '../schema/party.js';
import { goodsReceipts, purchaseReturnLines, purchaseReturns } from '../schema/purchasing.js';
import { asDb } from './tx.js';

type ReturnRow = typeof purchaseReturns.$inferSelect;
type LineRow = typeof purchaseReturnLines.$inferSelect;

type LabeledLineRow = LineRow & {
  readonly itemSku: string;
  readonly itemName: string;
  readonly baseUomCode: string;
  readonly currency: string;
};

function toLineProps(row: LineRow, currency: string): PurchaseReturnLineProps {
  return {
    id: row.id,
    purchaseReturnId: row.purchaseReturnId,
    lineNo: row.lineNo,
    goodsReceiptLineId: row.goodsReceiptLineId,
    purchaseOrderLineId: row.purchaseOrderLineId,
    itemId: row.itemId,
    quantity: Quantity.fromString(row.quantity),
    unitPrice: Money.fromString(row.unitPrice, currency),
    taxRate: Quantity.fromString(row.taxRate),
    netAmount: Money.fromString(row.netAmount, currency),
    taxAmount: Money.fromString(row.taxAmount, currency),
    grossAmount: Money.fromString(row.grossAmount, currency),
  };
}

function toLineRow(row: LabeledLineRow): PurchaseReturnLineRow {
  return {
    line: toLineProps(row, row.currency),
    itemSku: row.itemSku,
    itemName: row.itemName,
    baseUomCode: row.baseUomCode,
  };
}

function toReturn(row: ReturnRow, lines: readonly PurchaseReturnLineProps[]): PurchaseReturn {
  return PurchaseReturnModel.rehydrate({
    id: row.id,
    companyId: row.companyId,
    docNo: row.docNo,
    goodsReceiptId: row.goodsReceiptId,
    purchaseOrderId: row.purchaseOrderId,
    supplierPartyId: row.supplierPartyId,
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

function lineValues(purchaseReturn: PurchaseReturn) {
  const props = purchaseReturn.snapshot;
  return props.lines.map((line) => ({
    id: line.id,
    companyId: props.companyId,
    purchaseReturnId: props.id,
    goodsReceiptLineId: line.goodsReceiptLineId,
    purchaseOrderLineId: line.purchaseOrderLineId,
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

function headerValues(purchaseReturn: PurchaseReturn) {
  const props = purchaseReturn.snapshot;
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
): Promise<Map<string, PurchaseReturnLineRow[]>> {
  const byReturn = new Map<string, PurchaseReturnLineRow[]>();
  if (returnIds.length === 0) {
    return byReturn;
  }
  const rows: LabeledLineRow[] = await db
    .select({
      id: purchaseReturnLines.id,
      companyId: purchaseReturnLines.companyId,
      purchaseReturnId: purchaseReturnLines.purchaseReturnId,
      goodsReceiptLineId: purchaseReturnLines.goodsReceiptLineId,
      purchaseOrderLineId: purchaseReturnLines.purchaseOrderLineId,
      itemId: purchaseReturnLines.itemId,
      lineNo: purchaseReturnLines.lineNo,
      quantity: purchaseReturnLines.quantity,
      unitPrice: purchaseReturnLines.unitPrice,
      taxRate: purchaseReturnLines.taxRate,
      netAmount: purchaseReturnLines.netAmount,
      taxAmount: purchaseReturnLines.taxAmount,
      grossAmount: purchaseReturnLines.grossAmount,
      itemSku: items.sku,
      itemName: items.name,
      baseUomCode: uoms.code,
      currency: purchaseReturns.currency,
    })
    .from(purchaseReturnLines)
    .innerJoin(items, eq(items.id, purchaseReturnLines.itemId))
    .innerJoin(uoms, eq(uoms.id, items.baseUomId))
    .innerJoin(purchaseReturns, eq(purchaseReturns.id, purchaseReturnLines.purchaseReturnId))
    .where(
      and(
        eq(purchaseReturnLines.companyId, companyId),
        inArray(purchaseReturnLines.purchaseReturnId, [...returnIds]),
      ),
    )
    .orderBy(asc(purchaseReturnLines.purchaseReturnId), asc(purchaseReturnLines.lineNo));

  for (const row of rows) {
    const lineRow = toLineRow(row);
    const list = byReturn.get(row.purchaseReturnId);
    if (list) {
      list.push(lineRow);
    } else {
      byReturn.set(row.purchaseReturnId, [lineRow]);
    }
  }
  return byReturn;
}

async function loadReturns(
  db: Database,
  companyId: string,
  conditions: readonly SQL[],
  limit: number,
): Promise<PurchaseReturnListRow[]> {
  const headers = await db
    .select({
      purchaseReturn: purchaseReturns,
      supplierCode: parties.code,
      supplierName: parties.name,
      warehouseCode: warehouses.code,
      warehouseName: warehouses.name,
      receiptDocNo: goodsReceipts.docNo,
    })
    .from(purchaseReturns)
    .innerJoin(parties, eq(parties.id, purchaseReturns.supplierPartyId))
    .innerJoin(warehouses, eq(warehouses.id, purchaseReturns.warehouseId))
    .innerJoin(goodsReceipts, eq(goodsReceipts.id, purchaseReturns.goodsReceiptId))
    .where(and(...conditions))
    .orderBy(
      desc(purchaseReturns.returnDate),
      desc(purchaseReturns.createdAt),
      desc(purchaseReturns.id),
    )
    .limit(limit);
  if (headers.length === 0) {
    return [];
  }

  const lines = await labeledLines(
    db,
    companyId,
    headers.map((header) => header.purchaseReturn.id),
  );
  return headers.map((header) => {
    const lineRows = lines.get(header.purchaseReturn.id) ?? [];
    return {
      purchaseReturn: toReturn(
        header.purchaseReturn,
        lineRows.map((row) => row.line),
      ),
      supplierCode: header.supplierCode,
      supplierName: header.supplierName,
      warehouseCode: header.warehouseCode,
      warehouseName: header.warehouseName,
      receiptDocNo: header.receiptDocNo,
      lines: lineRows,
    };
  });
}

export class DrizzlePurchaseReturnRepository implements PurchaseReturnRepository {
  async insert(tx: Tx, purchaseReturn: PurchaseReturn): Promise<void> {
    const db = asDb(tx);
    const props = purchaseReturn.snapshot;
    await db.insert(purchaseReturns).values({
      id: props.id,
      companyId: props.companyId,
      docNo: props.docNo,
      goodsReceiptId: props.goodsReceiptId,
      purchaseOrderId: props.purchaseOrderId,
      supplierPartyId: props.supplierPartyId,
      warehouseId: props.warehouseId,
      returnDate: props.returnDate,
      currency: props.currency,
      ...headerValues(purchaseReturn),
      createdAt: props.createdAt,
      createdBy: props.createdBy,
    });
    await db.insert(purchaseReturnLines).values(lineValues(purchaseReturn));
  }

  async update(tx: Tx, purchaseReturn: PurchaseReturn): Promise<boolean> {
    const props = purchaseReturn.snapshot;
    const [result] = await asDb(tx)
      .update(purchaseReturns)
      .set(headerValues(purchaseReturn))
      .where(
        and(
          eq(purchaseReturns.id, props.id),
          eq(purchaseReturns.companyId, props.companyId),
          eq(purchaseReturns.version, props.version - 1),
        ),
      );
    return result.affectedRows > 0;
  }

  async findById(tx: Tx, companyId: string, id: string): Promise<PurchaseReturnListRow | null> {
    const rows = await loadReturns(
      asDb(tx),
      companyId,
      [eq(purchaseReturns.companyId, companyId), eq(purchaseReturns.id, id)],
      1,
    );
    return rows[0] ?? null;
  }

  async list(
    tx: Tx,
    companyId: string,
    filter: ListPurchaseReturnsFilter,
  ): Promise<PurchaseReturnListRow[]> {
    const conditions: SQL[] = [eq(purchaseReturns.companyId, companyId)];
    if (filter.status) {
      conditions.push(eq(purchaseReturns.status, filter.status));
    }
    if (filter.goodsReceiptId) {
      conditions.push(eq(purchaseReturns.goodsReceiptId, filter.goodsReceiptId));
    }
    if (filter.supplierPartyId) {
      conditions.push(eq(purchaseReturns.supplierPartyId, filter.supplierPartyId));
    }
    return loadReturns(asDb(tx), companyId, conditions, filter.limit);
  }
}

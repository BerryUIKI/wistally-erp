import type {
  DocumentStatus,
  GoodsReceipt,
  GoodsReceiptLineProps,
  GoodsReceiptLineRow,
  GoodsReceiptListRow,
  GoodsReceiptRepository,
  ListGoodsReceiptsFilter,
} from '@wistally/domain';
import { GoodsReceipt as GoodsReceiptModel } from '@wistally/domain';
import type { Tx } from '@wistally/kernel';
import { Money, Quantity } from '@wistally/kernel';
import { type SQL, and, asc, desc, eq, inArray } from 'drizzle-orm';
import { alias } from 'drizzle-orm/mysql-core';

import type { Database } from '../client.js';
import { items, uoms } from '../schema/catalog.js';
import { warehouses } from '../schema/org.js';
import { parties } from '../schema/party.js';
import { goodsReceiptLines, goodsReceipts, purchaseOrders } from '../schema/purchasing.js';
import { asDb } from './tx.js';

type ReceiptRow = typeof goodsReceipts.$inferSelect;
type LineRow = typeof goodsReceiptLines.$inferSelect;

type LabeledLineRow = LineRow & {
  readonly itemSku: string;
  readonly itemName: string;
  readonly baseUomCode: string;
  readonly currency: string;
};

function toLineProps(row: LineRow, currency: string): GoodsReceiptLineProps {
  return {
    id: row.id,
    goodsReceiptId: row.goodsReceiptId,
    purchaseOrderLineId: row.purchaseOrderLineId,
    lineNo: row.lineNo,
    itemId: row.itemId,
    quantity: Quantity.fromString(row.quantity),
    unitPrice: Money.fromString(row.unitPrice, currency),
    taxRate: Quantity.fromString(row.taxRate),
    netAmount: Money.fromString(row.netAmount, currency),
    taxAmount: Money.fromString(row.taxAmount, currency),
    grossAmount: Money.fromString(row.grossAmount, currency),
    invoicedQuantity: Quantity.fromString(row.invoicedQty),
    returnedQuantity: Quantity.fromString(row.returnedQty),
  };
}

function toLineRow(row: LabeledLineRow): GoodsReceiptLineRow {
  return {
    line: toLineProps(row, row.currency),
    itemSku: row.itemSku,
    itemName: row.itemName,
    baseUomCode: row.baseUomCode,
  };
}

function toReceipt(row: ReceiptRow, lines: readonly GoodsReceiptLineProps[]): GoodsReceipt {
  return GoodsReceiptModel.rehydrate({
    id: row.id,
    companyId: row.companyId,
    docNo: row.docNo,
    purchaseOrderId: row.purchaseOrderId,
    supplierPartyId: row.supplierPartyId,
    warehouseId: row.warehouseId,
    receiptDate: row.receiptDate,
    status: row.status as DocumentStatus,
    currency: row.currency,
    netAmount: Money.fromString(row.netAmount, row.currency),
    taxAmount: Money.fromString(row.taxAmount, row.currency),
    grossAmount: Money.fromString(row.grossAmount, row.currency),
    note: row.note,
    lines,
    postedAt: row.postedAt,
    postedBy: row.postedBy,
    reversalOfId: row.reversalOfId,
    createdAt: row.createdAt,
    createdBy: row.createdBy,
    updatedAt: row.updatedAt,
    updatedBy: row.updatedBy,
    version: row.version,
  });
}

function lineValues(receipt: GoodsReceipt) {
  const props = receipt.snapshot;
  return props.lines.map((line) => ({
    id: line.id,
    companyId: props.companyId,
    goodsReceiptId: props.id,
    purchaseOrderLineId: line.purchaseOrderLineId,
    itemId: line.itemId,
    lineNo: line.lineNo,
    quantity: line.quantity.toStorageString(),
    unitPrice: line.unitPrice.toStorageString(),
    taxRate: line.taxRate.toStorageString(),
    netAmount: line.netAmount.toStorageString(),
    taxAmount: line.taxAmount.toStorageString(),
    grossAmount: line.grossAmount.toStorageString(),
    invoicedQty: line.invoicedQuantity.toStorageString(),
    returnedQty: line.returnedQuantity.toStorageString(),
  }));
}

function headerValues(receipt: GoodsReceipt) {
  const props = receipt.snapshot;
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
  receiptIds: readonly string[],
): Promise<Map<string, GoodsReceiptLineRow[]>> {
  const byReceipt = new Map<string, GoodsReceiptLineRow[]>();
  if (receiptIds.length === 0) {
    return byReceipt;
  }
  const rows: LabeledLineRow[] = await db
    .select({
      id: goodsReceiptLines.id,
      companyId: goodsReceiptLines.companyId,
      goodsReceiptId: goodsReceiptLines.goodsReceiptId,
      purchaseOrderLineId: goodsReceiptLines.purchaseOrderLineId,
      itemId: goodsReceiptLines.itemId,
      lineNo: goodsReceiptLines.lineNo,
      quantity: goodsReceiptLines.quantity,
      unitPrice: goodsReceiptLines.unitPrice,
      taxRate: goodsReceiptLines.taxRate,
      netAmount: goodsReceiptLines.netAmount,
      taxAmount: goodsReceiptLines.taxAmount,
      grossAmount: goodsReceiptLines.grossAmount,
      invoicedQty: goodsReceiptLines.invoicedQty,
      returnedQty: goodsReceiptLines.returnedQty,
      itemSku: items.sku,
      itemName: items.name,
      baseUomCode: uoms.code,
      currency: goodsReceipts.currency,
    })
    .from(goodsReceiptLines)
    .innerJoin(items, eq(items.id, goodsReceiptLines.itemId))
    .innerJoin(uoms, eq(uoms.id, items.baseUomId))
    .innerJoin(goodsReceipts, eq(goodsReceipts.id, goodsReceiptLines.goodsReceiptId))
    .where(
      and(
        eq(goodsReceiptLines.companyId, companyId),
        inArray(goodsReceiptLines.goodsReceiptId, [...receiptIds]),
      ),
    )
    .orderBy(asc(goodsReceiptLines.goodsReceiptId), asc(goodsReceiptLines.lineNo));

  for (const row of rows) {
    const lineRow = toLineRow(row);
    const list = byReceipt.get(row.goodsReceiptId);
    if (list) {
      list.push(lineRow);
    } else {
      byReceipt.set(row.goodsReceiptId, [lineRow]);
    }
  }
  return byReceipt;
}

async function loadReceipts(
  db: Database,
  companyId: string,
  conditions: readonly SQL[],
  limit: number,
): Promise<GoodsReceiptListRow[]> {
  const originals = alias(goodsReceipts, 'reversed_receipt');
  const headers = await db
    .select({
      receipt: goodsReceipts,
      supplierCode: parties.code,
      supplierName: parties.name,
      warehouseCode: warehouses.code,
      warehouseName: warehouses.name,
      orderDocNo: purchaseOrders.docNo,
      reversalOfDocNo: originals.docNo,
    })
    .from(goodsReceipts)
    .innerJoin(parties, eq(parties.id, goodsReceipts.supplierPartyId))
    .innerJoin(warehouses, eq(warehouses.id, goodsReceipts.warehouseId))
    .innerJoin(purchaseOrders, eq(purchaseOrders.id, goodsReceipts.purchaseOrderId))
    .leftJoin(originals, eq(originals.id, goodsReceipts.reversalOfId))
    .where(and(...conditions))
    .orderBy(desc(goodsReceipts.receiptDate), desc(goodsReceipts.createdAt), desc(goodsReceipts.id))
    .limit(limit);
  if (headers.length === 0) {
    return [];
  }

  const lines = await labeledLines(
    db,
    companyId,
    headers.map((header) => header.receipt.id),
  );
  return headers.map((header) => {
    const lineRows = lines.get(header.receipt.id) ?? [];
    return {
      receipt: toReceipt(
        header.receipt,
        lineRows.map((row) => row.line),
      ),
      supplierCode: header.supplierCode,
      supplierName: header.supplierName,
      warehouseCode: header.warehouseCode,
      warehouseName: header.warehouseName,
      orderDocNo: header.orderDocNo,
      reversalOfDocNo: header.reversalOfDocNo,
      lines: lineRows,
    };
  });
}

export class DrizzleGoodsReceiptRepository implements GoodsReceiptRepository {
  async insert(tx: Tx, receipt: GoodsReceipt): Promise<void> {
    const db = asDb(tx);
    const props = receipt.snapshot;
    await db.insert(goodsReceipts).values({
      id: props.id,
      companyId: props.companyId,
      docNo: props.docNo,
      purchaseOrderId: props.purchaseOrderId,
      supplierPartyId: props.supplierPartyId,
      warehouseId: props.warehouseId,
      receiptDate: props.receiptDate,
      status: props.status,
      currency: props.currency,
      netAmount: props.netAmount.toStorageString(),
      taxAmount: props.taxAmount.toStorageString(),
      grossAmount: props.grossAmount.toStorageString(),
      note: props.note,
      postedAt: props.postedAt,
      postedBy: props.postedBy,
      reversalOfId: props.reversalOfId,
      createdAt: props.createdAt,
      createdBy: props.createdBy,
      updatedAt: props.updatedAt,
      updatedBy: props.updatedBy,
      version: props.version,
    });
    await db.insert(goodsReceiptLines).values(lineValues(receipt));
  }

  async update(tx: Tx, receipt: GoodsReceipt): Promise<boolean> {
    const props = receipt.snapshot;
    const [result] = await asDb(tx)
      .update(goodsReceipts)
      .set(headerValues(receipt))
      .where(
        and(
          eq(goodsReceipts.id, props.id),
          eq(goodsReceipts.companyId, props.companyId),
          eq(goodsReceipts.version, props.version - 1),
        ),
      );
    return result.affectedRows > 0;
  }

  async lockById(tx: Tx, companyId: string, id: string): Promise<GoodsReceipt | null> {
    const db = asDb(tx);
    const rows = await db
      .select()
      .from(goodsReceipts)
      .where(and(eq(goodsReceipts.companyId, companyId), eq(goodsReceipts.id, id)))
      .for('update');
    const row = rows[0];
    if (!row) {
      return null;
    }
    const lines = await db
      .select()
      .from(goodsReceiptLines)
      .where(eq(goodsReceiptLines.goodsReceiptId, id))
      .orderBy(asc(goodsReceiptLines.lineNo));
    return toReceipt(
      row,
      lines.map((line) => toLineProps(line, row.currency)),
    );
  }

  async updateInvoiced(tx: Tx, receipt: GoodsReceipt): Promise<boolean> {
    const db = asDb(tx);
    const props = receipt.snapshot;
    const [result] = await db
      .update(goodsReceipts)
      .set({
        updatedAt: props.updatedAt,
        updatedBy: props.updatedBy,
        version: props.version,
      })
      .where(
        and(
          eq(goodsReceipts.id, props.id),
          eq(goodsReceipts.companyId, props.companyId),
          eq(goodsReceipts.version, props.version - 1),
        ),
      );
    if (result.affectedRows === 0) {
      return false;
    }
    for (const line of props.lines) {
      await db
        .update(goodsReceiptLines)
        .set({ invoicedQty: line.invoicedQuantity.toStorageString() })
        .where(eq(goodsReceiptLines.id, line.id));
    }
    return true;
  }

  async updateReturned(tx: Tx, receipt: GoodsReceipt): Promise<boolean> {
    const db = asDb(tx);
    const props = receipt.snapshot;
    const [result] = await db
      .update(goodsReceipts)
      .set({
        updatedAt: props.updatedAt,
        updatedBy: props.updatedBy,
        version: props.version,
      })
      .where(
        and(
          eq(goodsReceipts.id, props.id),
          eq(goodsReceipts.companyId, props.companyId),
          eq(goodsReceipts.version, props.version - 1),
        ),
      );
    if (result.affectedRows === 0) {
      return false;
    }
    for (const line of props.lines) {
      await db
        .update(goodsReceiptLines)
        .set({ returnedQty: line.returnedQuantity.toStorageString() })
        .where(eq(goodsReceiptLines.id, line.id));
    }
    return true;
  }

  async findById(tx: Tx, companyId: string, id: string): Promise<GoodsReceiptListRow | null> {
    const rows = await loadReceipts(
      asDb(tx),
      companyId,
      [eq(goodsReceipts.companyId, companyId), eq(goodsReceipts.id, id)],
      1,
    );
    return rows[0] ?? null;
  }

  async list(
    tx: Tx,
    companyId: string,
    filter: ListGoodsReceiptsFilter,
  ): Promise<GoodsReceiptListRow[]> {
    const conditions: SQL[] = [eq(goodsReceipts.companyId, companyId)];
    if (filter.status) {
      conditions.push(eq(goodsReceipts.status, filter.status));
    }
    if (filter.purchaseOrderId) {
      conditions.push(eq(goodsReceipts.purchaseOrderId, filter.purchaseOrderId));
    }
    return loadReceipts(asDb(tx), companyId, conditions, filter.limit);
  }
}

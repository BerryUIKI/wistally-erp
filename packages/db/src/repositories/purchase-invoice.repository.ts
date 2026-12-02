import type {
  DocumentStatus,
  ListPurchaseInvoicesFilter,
  PurchaseInvoice,
  PurchaseInvoiceLineProps,
  PurchaseInvoiceLineRow,
  PurchaseInvoiceListRow,
  PurchaseInvoiceRepository,
} from '@wistally/domain';
import { PurchaseInvoice as PurchaseInvoiceModel } from '@wistally/domain';
import type { Tx } from '@wistally/kernel';
import { Money, Quantity } from '@wistally/kernel';
import { type SQL, and, asc, desc, eq, inArray } from 'drizzle-orm';
import { alias } from 'drizzle-orm/mysql-core';

import type { Database } from '../client.js';
import { items, uoms } from '../schema/catalog.js';
import { parties } from '../schema/party.js';
import { goodsReceipts, purchaseInvoiceLines, purchaseInvoices } from '../schema/purchasing.js';
import { asDb } from './tx.js';

type InvoiceRow = typeof purchaseInvoices.$inferSelect;
type LineRow = typeof purchaseInvoiceLines.$inferSelect;

type LabeledLineRow = LineRow & {
  readonly itemSku: string;
  readonly itemName: string;
  readonly baseUomCode: string;
  readonly currency: string;
};

function toLineProps(row: LineRow, currency: string): PurchaseInvoiceLineProps {
  return {
    id: row.id,
    purchaseInvoiceId: row.purchaseInvoiceId,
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
    accruedNetAmount: Money.fromString(row.accruedNetAmount, currency),
    accruedTaxAmount: Money.fromString(row.accruedTaxAmount, currency),
  };
}

function toLineRow(row: LabeledLineRow): PurchaseInvoiceLineRow {
  return {
    line: toLineProps(row, row.currency),
    itemSku: row.itemSku,
    itemName: row.itemName,
    baseUomCode: row.baseUomCode,
  };
}

function toInvoice(row: InvoiceRow, lines: readonly PurchaseInvoiceLineProps[]): PurchaseInvoice {
  return PurchaseInvoiceModel.rehydrate({
    id: row.id,
    companyId: row.companyId,
    docNo: row.docNo,
    goodsReceiptId: row.goodsReceiptId,
    purchaseOrderId: row.purchaseOrderId,
    supplierPartyId: row.supplierPartyId,
    invoiceDate: row.invoiceDate,
    dueDate: row.dueDate,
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

function lineValues(invoice: PurchaseInvoice) {
  const props = invoice.snapshot;
  return props.lines.map((line) => ({
    id: line.id,
    companyId: props.companyId,
    purchaseInvoiceId: props.id,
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
    accruedNetAmount: line.accruedNetAmount.toStorageString(),
    accruedTaxAmount: line.accruedTaxAmount.toStorageString(),
  }));
}

function headerValues(invoice: PurchaseInvoice) {
  const props = invoice.snapshot;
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
  invoiceIds: readonly string[],
): Promise<Map<string, PurchaseInvoiceLineRow[]>> {
  const byInvoice = new Map<string, PurchaseInvoiceLineRow[]>();
  if (invoiceIds.length === 0) {
    return byInvoice;
  }
  const rows: LabeledLineRow[] = await db
    .select({
      id: purchaseInvoiceLines.id,
      companyId: purchaseInvoiceLines.companyId,
      purchaseInvoiceId: purchaseInvoiceLines.purchaseInvoiceId,
      goodsReceiptLineId: purchaseInvoiceLines.goodsReceiptLineId,
      purchaseOrderLineId: purchaseInvoiceLines.purchaseOrderLineId,
      itemId: purchaseInvoiceLines.itemId,
      lineNo: purchaseInvoiceLines.lineNo,
      quantity: purchaseInvoiceLines.quantity,
      unitPrice: purchaseInvoiceLines.unitPrice,
      taxRate: purchaseInvoiceLines.taxRate,
      netAmount: purchaseInvoiceLines.netAmount,
      taxAmount: purchaseInvoiceLines.taxAmount,
      grossAmount: purchaseInvoiceLines.grossAmount,
      accruedNetAmount: purchaseInvoiceLines.accruedNetAmount,
      accruedTaxAmount: purchaseInvoiceLines.accruedTaxAmount,
      itemSku: items.sku,
      itemName: items.name,
      baseUomCode: uoms.code,
      currency: purchaseInvoices.currency,
    })
    .from(purchaseInvoiceLines)
    .innerJoin(items, eq(items.id, purchaseInvoiceLines.itemId))
    .innerJoin(uoms, eq(uoms.id, items.baseUomId))
    .innerJoin(purchaseInvoices, eq(purchaseInvoices.id, purchaseInvoiceLines.purchaseInvoiceId))
    .where(
      and(
        eq(purchaseInvoiceLines.companyId, companyId),
        inArray(purchaseInvoiceLines.purchaseInvoiceId, [...invoiceIds]),
      ),
    )
    .orderBy(asc(purchaseInvoiceLines.purchaseInvoiceId), asc(purchaseInvoiceLines.lineNo));

  for (const row of rows) {
    const lineRow = toLineRow(row);
    const list = byInvoice.get(row.purchaseInvoiceId);
    if (list) {
      list.push(lineRow);
    } else {
      byInvoice.set(row.purchaseInvoiceId, [lineRow]);
    }
  }
  return byInvoice;
}

async function loadInvoices(
  db: Database,
  companyId: string,
  conditions: readonly SQL[],
  limit: number,
): Promise<PurchaseInvoiceListRow[]> {
  const originals = alias(purchaseInvoices, 'reversed_invoice');
  const headers = await db
    .select({
      invoice: purchaseInvoices,
      supplierCode: parties.code,
      supplierName: parties.name,
      receiptDocNo: goodsReceipts.docNo,
      reversalOfDocNo: originals.docNo,
    })
    .from(purchaseInvoices)
    .innerJoin(parties, eq(parties.id, purchaseInvoices.supplierPartyId))
    .innerJoin(goodsReceipts, eq(goodsReceipts.id, purchaseInvoices.goodsReceiptId))
    .leftJoin(originals, eq(originals.id, purchaseInvoices.reversalOfId))
    .where(and(...conditions))
    .orderBy(
      desc(purchaseInvoices.invoiceDate),
      desc(purchaseInvoices.createdAt),
      desc(purchaseInvoices.id),
    )
    .limit(limit);
  if (headers.length === 0) {
    return [];
  }

  const lines = await labeledLines(
    db,
    companyId,
    headers.map((header) => header.invoice.id),
  );
  return headers.map((header) => {
    const lineRows = lines.get(header.invoice.id) ?? [];
    return {
      invoice: toInvoice(
        header.invoice,
        lineRows.map((row) => row.line),
      ),
      supplierCode: header.supplierCode,
      supplierName: header.supplierName,
      receiptDocNo: header.receiptDocNo,
      reversalOfDocNo: header.reversalOfDocNo,
      lines: lineRows,
    };
  });
}

export class DrizzlePurchaseInvoiceRepository implements PurchaseInvoiceRepository {
  async insert(tx: Tx, invoice: PurchaseInvoice): Promise<void> {
    const db = asDb(tx);
    const props = invoice.snapshot;
    await db.insert(purchaseInvoices).values({
      id: props.id,
      companyId: props.companyId,
      docNo: props.docNo,
      goodsReceiptId: props.goodsReceiptId,
      purchaseOrderId: props.purchaseOrderId,
      supplierPartyId: props.supplierPartyId,
      invoiceDate: props.invoiceDate,
      dueDate: props.dueDate,
      currency: props.currency,
      reversalOfId: props.reversalOfId,
      ...headerValues(invoice),
      createdAt: props.createdAt,
      createdBy: props.createdBy,
    });
    await db.insert(purchaseInvoiceLines).values(lineValues(invoice));
  }

  async update(tx: Tx, invoice: PurchaseInvoice): Promise<boolean> {
    const props = invoice.snapshot;
    const [result] = await asDb(tx)
      .update(purchaseInvoices)
      .set(headerValues(invoice))
      .where(
        and(
          eq(purchaseInvoices.id, props.id),
          eq(purchaseInvoices.companyId, props.companyId),
          eq(purchaseInvoices.version, props.version - 1),
        ),
      );
    return result.affectedRows > 0;
  }

  async findById(tx: Tx, companyId: string, id: string): Promise<PurchaseInvoiceListRow | null> {
    const rows = await loadInvoices(
      asDb(tx),
      companyId,
      [eq(purchaseInvoices.companyId, companyId), eq(purchaseInvoices.id, id)],
      1,
    );
    return rows[0] ?? null;
  }

  async list(
    tx: Tx,
    companyId: string,
    filter: ListPurchaseInvoicesFilter,
  ): Promise<PurchaseInvoiceListRow[]> {
    const conditions: SQL[] = [eq(purchaseInvoices.companyId, companyId)];
    if (filter.status) {
      conditions.push(eq(purchaseInvoices.status, filter.status));
    }
    if (filter.goodsReceiptId) {
      conditions.push(eq(purchaseInvoices.goodsReceiptId, filter.goodsReceiptId));
    }
    if (filter.supplierPartyId) {
      conditions.push(eq(purchaseInvoices.supplierPartyId, filter.supplierPartyId));
    }
    return loadInvoices(asDb(tx), companyId, conditions, filter.limit);
  }
}

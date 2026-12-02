import type {
  DocumentStatus,
  ListSalesInvoicesFilter,
  SalesInvoice,
  SalesInvoiceLineProps,
  SalesInvoiceLineRow,
  SalesInvoiceListRow,
  SalesInvoiceRepository,
} from '@wistally/domain';
import { SalesInvoice as SalesInvoiceModel } from '@wistally/domain';
import type { Tx } from '@wistally/kernel';
import { Money, Quantity } from '@wistally/kernel';
import { type SQL, and, asc, desc, eq, inArray } from 'drizzle-orm';
import { alias } from 'drizzle-orm/mysql-core';

import type { Database } from '../client.js';
import { items, uoms } from '../schema/catalog.js';
import { parties } from '../schema/party.js';
import { deliveries, salesInvoiceLines, salesInvoices, salesOrders } from '../schema/sales.js';
import { asDb } from './tx.js';

type InvoiceRow = typeof salesInvoices.$inferSelect;
type LineRow = typeof salesInvoiceLines.$inferSelect;

type LabeledLineRow = LineRow & {
  readonly itemSku: string;
  readonly itemName: string;
  readonly baseUomCode: string;
  readonly currency: string;
};

function toLineProps(row: LineRow, currency: string): SalesInvoiceLineProps {
  return {
    id: row.id,
    salesInvoiceId: row.salesInvoiceId,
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

function toLineRow(row: LabeledLineRow): SalesInvoiceLineRow {
  return {
    line: toLineProps(row, row.currency),
    itemSku: row.itemSku,
    itemName: row.itemName,
    baseUomCode: row.baseUomCode,
  };
}

function toInvoice(row: InvoiceRow, lines: readonly SalesInvoiceLineProps[]): SalesInvoice {
  return SalesInvoiceModel.rehydrate({
    id: row.id,
    companyId: row.companyId,
    docNo: row.docNo,
    deliveryId: row.deliveryId,
    salesOrderId: row.salesOrderId,
    customerPartyId: row.customerPartyId,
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

function lineValues(invoice: SalesInvoice) {
  const props = invoice.snapshot;
  return props.lines.map((line) => ({
    id: line.id,
    companyId: props.companyId,
    salesInvoiceId: props.id,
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

function headerValues(invoice: SalesInvoice) {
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
): Promise<Map<string, SalesInvoiceLineRow[]>> {
  const byInvoice = new Map<string, SalesInvoiceLineRow[]>();
  if (invoiceIds.length === 0) {
    return byInvoice;
  }
  const rows: LabeledLineRow[] = await db
    .select({
      id: salesInvoiceLines.id,
      companyId: salesInvoiceLines.companyId,
      salesInvoiceId: salesInvoiceLines.salesInvoiceId,
      deliveryLineId: salesInvoiceLines.deliveryLineId,
      salesOrderLineId: salesInvoiceLines.salesOrderLineId,
      itemId: salesInvoiceLines.itemId,
      lineNo: salesInvoiceLines.lineNo,
      quantity: salesInvoiceLines.quantity,
      unitPrice: salesInvoiceLines.unitPrice,
      taxRate: salesInvoiceLines.taxRate,
      netAmount: salesInvoiceLines.netAmount,
      taxAmount: salesInvoiceLines.taxAmount,
      grossAmount: salesInvoiceLines.grossAmount,
      itemSku: items.sku,
      itemName: items.name,
      baseUomCode: uoms.code,
      currency: salesInvoices.currency,
    })
    .from(salesInvoiceLines)
    .innerJoin(items, eq(items.id, salesInvoiceLines.itemId))
    .innerJoin(uoms, eq(uoms.id, items.baseUomId))
    .innerJoin(salesInvoices, eq(salesInvoices.id, salesInvoiceLines.salesInvoiceId))
    .where(
      and(
        eq(salesInvoiceLines.companyId, companyId),
        inArray(salesInvoiceLines.salesInvoiceId, [...invoiceIds]),
      ),
    )
    .orderBy(asc(salesInvoiceLines.salesInvoiceId), asc(salesInvoiceLines.lineNo));

  for (const row of rows) {
    const lineRow = toLineRow(row);
    const list = byInvoice.get(row.salesInvoiceId);
    if (list) {
      list.push(lineRow);
    } else {
      byInvoice.set(row.salesInvoiceId, [lineRow]);
    }
  }
  return byInvoice;
}

async function loadInvoices(
  db: Database,
  companyId: string,
  conditions: readonly SQL[],
  limit: number,
): Promise<SalesInvoiceListRow[]> {
  const originals = alias(salesInvoices, 'reversed_invoice');
  const headers = await db
    .select({
      invoice: salesInvoices,
      deliveryDocNo: deliveries.docNo,
      orderDocNo: salesOrders.docNo,
      customerCode: parties.code,
      customerName: parties.name,
      reversalOfDocNo: originals.docNo,
    })
    .from(salesInvoices)
    .innerJoin(deliveries, eq(deliveries.id, salesInvoices.deliveryId))
    .innerJoin(salesOrders, eq(salesOrders.id, salesInvoices.salesOrderId))
    .innerJoin(parties, eq(parties.id, salesInvoices.customerPartyId))
    .leftJoin(originals, eq(originals.id, salesInvoices.reversalOfId))
    .where(and(...conditions))
    .orderBy(desc(salesInvoices.invoiceDate), desc(salesInvoices.createdAt), desc(salesInvoices.id))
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
      deliveryDocNo: header.deliveryDocNo,
      orderDocNo: header.orderDocNo,
      customerCode: header.customerCode,
      customerName: header.customerName,
      reversalOfDocNo: header.reversalOfDocNo,
      lines: lineRows,
    };
  });
}

/** Sales invoice persistence. Lines never change after creation. */
export class DrizzleSalesInvoiceRepository implements SalesInvoiceRepository {
  async insert(tx: Tx, invoice: SalesInvoice): Promise<void> {
    const db = asDb(tx);
    const props = invoice.snapshot;
    await db.insert(salesInvoices).values({
      id: props.id,
      companyId: props.companyId,
      docNo: props.docNo,
      deliveryId: props.deliveryId,
      salesOrderId: props.salesOrderId,
      customerPartyId: props.customerPartyId,
      invoiceDate: props.invoiceDate,
      dueDate: props.dueDate,
      currency: props.currency,
      reversalOfId: props.reversalOfId,
      ...headerValues(invoice),
      createdAt: props.createdAt,
      createdBy: props.createdBy,
    });
    await db.insert(salesInvoiceLines).values(lineValues(invoice));
  }

  async update(tx: Tx, invoice: SalesInvoice): Promise<boolean> {
    const props = invoice.snapshot;
    const [result] = await asDb(tx)
      .update(salesInvoices)
      .set(headerValues(invoice))
      .where(
        and(
          eq(salesInvoices.id, props.id),
          eq(salesInvoices.companyId, props.companyId),
          eq(salesInvoices.version, props.version - 1),
        ),
      );
    return result.affectedRows > 0;
  }

  async findById(tx: Tx, companyId: string, id: string): Promise<SalesInvoiceListRow | null> {
    const rows = await loadInvoices(
      asDb(tx),
      companyId,
      [eq(salesInvoices.companyId, companyId), eq(salesInvoices.id, id)],
      1,
    );
    return rows[0] ?? null;
  }

  async list(
    tx: Tx,
    companyId: string,
    filter: ListSalesInvoicesFilter,
  ): Promise<SalesInvoiceListRow[]> {
    const conditions: SQL[] = [eq(salesInvoices.companyId, companyId)];
    if (filter.status) {
      conditions.push(eq(salesInvoices.status, filter.status));
    }
    if (filter.deliveryId) {
      conditions.push(eq(salesInvoices.deliveryId, filter.deliveryId));
    }
    if (filter.customerPartyId) {
      conditions.push(eq(salesInvoices.customerPartyId, filter.customerPartyId));
    }
    return loadInvoices(asDb(tx), companyId, conditions, filter.limit);
  }
}

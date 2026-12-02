import { sql } from 'drizzle-orm';
import {
  char,
  check,
  date,
  datetime,
  decimal,
  foreignKey,
  index,
  int,
  mysqlTable,
  uniqueIndex,
  varchar,
} from 'drizzle-orm/mysql-core';

import { items } from './catalog.js';
import { companies } from './common.js';
import { warehouses } from './org.js';
import { parties } from './party.js';

const timestamps = () => ({
  createdAt: datetime('created_at', { mode: 'date', fsp: 3 }).notNull(),
  createdBy: char('created_by', { length: 36 }).notNull(),
  updatedAt: datetime('updated_at', { mode: 'date', fsp: 3 }).notNull(),
  updatedBy: char('updated_by', { length: 36 }).notNull(),
  version: int('version').notNull().default(1),
});

/**
 * A purchase order: what was ordered from a supplier, at what price.
 *
 * `received_qty` on the line is materialized rather than summed at read time.
 * Posting a receipt locks this order's header row first, so the over-receipt
 * check sees every other receipt that committed before it.
 */
export const purchaseOrders = mysqlTable(
  'purchase_orders',
  {
    id: char('id', { length: 36 }).primaryKey(),
    companyId: char('company_id', { length: 36 })
      .notNull()
      .references(() => companies.id),
    docNo: varchar('doc_no', { length: 32 }).notNull(),
    supplierPartyId: char('supplier_party_id', { length: 36 })
      .notNull()
      .references(() => parties.id),
    warehouseId: char('warehouse_id', { length: 36 })
      .notNull()
      .references(() => warehouses.id),
    orderDate: date('order_date', { mode: 'string' }).notNull(),
    expectedDate: date('expected_date', { mode: 'string' }),
    status: varchar('status', { length: 16 }).notNull().default('draft'),
    currency: char('currency', { length: 3 }).notNull(),
    netAmount: decimal('net_amount', { precision: 19, scale: 6 }).notNull().default('0.000000'),
    taxAmount: decimal('tax_amount', { precision: 19, scale: 6 }).notNull().default('0.000000'),
    grossAmount: decimal('gross_amount', { precision: 19, scale: 6 }).notNull().default('0.000000'),
    note: varchar('note', { length: 200 }),
    approvedAt: datetime('approved_at', { mode: 'date', fsp: 3 }),
    approvedBy: char('approved_by', { length: 36 }),
    ...timestamps(),
  },
  (table) => [
    uniqueIndex('uq_purchase_orders_company_doc').on(table.companyId, table.docNo),
    index('idx_purchase_orders_company_date').on(table.companyId, table.orderDate),
    index('idx_purchase_orders_company_supplier').on(table.companyId, table.supplierPartyId),
    index('idx_purchase_orders_company_status').on(table.companyId, table.status),
    check(
      'ck_purchase_orders_status',
      sql`${table.status} in ('draft','submitted','approved','posted','cancelled','reversed')`,
    ),
    check(
      'ck_purchase_orders_amounts',
      sql`${table.netAmount} >= 0 and ${table.taxAmount} >= 0 and ${table.grossAmount} >= 0`,
    ),
  ],
);

export const purchaseOrderLines = mysqlTable(
  'purchase_order_lines',
  {
    id: char('id', { length: 36 }).primaryKey(),
    companyId: char('company_id', { length: 36 })
      .notNull()
      .references(() => companies.id),
    purchaseOrderId: char('purchase_order_id', { length: 36 })
      .notNull()
      .references(() => purchaseOrders.id, { onDelete: 'cascade' }),
    itemId: char('item_id', { length: 36 })
      .notNull()
      .references(() => items.id),
    lineNo: int('line_no').notNull(),
    quantity: decimal('quantity', { precision: 19, scale: 6 }).notNull(),
    unitPrice: decimal('unit_price', { precision: 19, scale: 6 }).notNull(),
    taxRate: decimal('tax_rate', { precision: 7, scale: 6 }).notNull().default('0.000000'),
    netAmount: decimal('net_amount', { precision: 19, scale: 6 }).notNull(),
    taxAmount: decimal('tax_amount', { precision: 19, scale: 6 }).notNull(),
    grossAmount: decimal('gross_amount', { precision: 19, scale: 6 }).notNull(),
    receivedQty: decimal('received_qty', { precision: 19, scale: 6 }).notNull().default('0.000000'),
  },
  (table) => [
    uniqueIndex('uq_purchase_order_lines_no').on(table.purchaseOrderId, table.lineNo),
    index('idx_purchase_order_lines_company_item').on(table.companyId, table.itemId),
    check('ck_purchase_order_lines_quantity', sql`${table.quantity} > 0`),
    check('ck_purchase_order_lines_price', sql`${table.unitPrice} >= 0`),
    check('ck_purchase_order_lines_tax_rate', sql`${table.taxRate} >= 0 and ${table.taxRate} <= 1`),
    check(
      'ck_purchase_order_lines_received',
      sql`${table.receivedQty} >= 0 and ${table.receivedQty} <= ${table.quantity}`,
    ),
  ],
);

/**
 * Goods arriving against an approved order.
 *
 * The lines keep the order's price at the moment of receipt, so a later price
 * change on the order cannot restate what already came in.
 */
export const goodsReceipts = mysqlTable(
  'goods_receipts',
  {
    id: char('id', { length: 36 }).primaryKey(),
    companyId: char('company_id', { length: 36 })
      .notNull()
      .references(() => companies.id),
    docNo: varchar('doc_no', { length: 32 }).notNull(),
    purchaseOrderId: char('purchase_order_id', { length: 36 })
      .notNull()
      .references(() => purchaseOrders.id),
    supplierPartyId: char('supplier_party_id', { length: 36 })
      .notNull()
      .references(() => parties.id),
    warehouseId: char('warehouse_id', { length: 36 })
      .notNull()
      .references(() => warehouses.id),
    receiptDate: date('receipt_date', { mode: 'string' }).notNull(),
    status: varchar('status', { length: 16 }).notNull().default('draft'),
    currency: char('currency', { length: 3 }).notNull(),
    netAmount: decimal('net_amount', { precision: 19, scale: 6 }).notNull().default('0.000000'),
    taxAmount: decimal('tax_amount', { precision: 19, scale: 6 }).notNull().default('0.000000'),
    grossAmount: decimal('gross_amount', { precision: 19, scale: 6 }).notNull().default('0.000000'),
    note: varchar('note', { length: 200 }),
    postedAt: datetime('posted_at', { mode: 'date', fsp: 3 }),
    postedBy: char('posted_by', { length: 36 }),
    reversalOfId: char('reversal_of_id', { length: 36 }),
    ...timestamps(),
  },
  (table) => [
    uniqueIndex('uq_goods_receipts_company_doc').on(table.companyId, table.docNo),
    uniqueIndex('uq_goods_receipts_reversal').on(table.reversalOfId),
    index('idx_goods_receipts_company_date').on(table.companyId, table.receiptDate),
    index('idx_goods_receipts_company_order').on(table.companyId, table.purchaseOrderId),
    index('idx_goods_receipts_company_status').on(table.companyId, table.status),
    check(
      'ck_goods_receipts_status',
      sql`${table.status} in ('draft','submitted','approved','posted','cancelled','reversed')`,
    ),
    check(
      'ck_goods_receipts_amounts',
      sql`${table.netAmount} >= 0 and ${table.taxAmount} >= 0 and ${table.grossAmount} >= 0`,
    ),
  ],
);

export const goodsReceiptLines = mysqlTable(
  'goods_receipt_lines',
  {
    id: char('id', { length: 36 }).primaryKey(),
    companyId: char('company_id', { length: 36 })
      .notNull()
      .references(() => companies.id),
    goodsReceiptId: char('goods_receipt_id', { length: 36 })
      .notNull()
      .references(() => goodsReceipts.id, { onDelete: 'cascade' }),
    purchaseOrderLineId: char('purchase_order_line_id', { length: 36 }).notNull(),
    itemId: char('item_id', { length: 36 })
      .notNull()
      .references(() => items.id),
    lineNo: int('line_no').notNull(),
    quantity: decimal('quantity', { precision: 19, scale: 6 }).notNull(),
    unitPrice: decimal('unit_price', { precision: 19, scale: 6 }).notNull(),
    taxRate: decimal('tax_rate', { precision: 7, scale: 6 }).notNull().default('0.000000'),
    netAmount: decimal('net_amount', { precision: 19, scale: 6 }).notNull(),
    taxAmount: decimal('tax_amount', { precision: 19, scale: 6 }).notNull(),
    grossAmount: decimal('gross_amount', { precision: 19, scale: 6 }).notNull(),
    invoicedQty: decimal('invoiced_qty', { precision: 19, scale: 6 }).notNull().default('0.000000'),
    returnedQty: decimal('returned_qty', { precision: 19, scale: 6 }).notNull().default('0.000000'),
  },
  (table) => [
    uniqueIndex('uq_goods_receipt_lines_no').on(table.goodsReceiptId, table.lineNo),
    // Named by hand: the generated name is 68 characters, past MySQL's limit of 64.
    foreignKey({
      name: 'fk_goods_receipt_lines_order_line',
      columns: [table.purchaseOrderLineId],
      foreignColumns: [purchaseOrderLines.id],
    }),
    index('idx_goods_receipt_lines_order_line').on(table.purchaseOrderLineId),
    index('idx_goods_receipt_lines_company_item').on(table.companyId, table.itemId),
    check('ck_goods_receipt_lines_quantity', sql`${table.quantity} > 0`),
    check('ck_goods_receipt_lines_price', sql`${table.unitPrice} >= 0`),
    check('ck_goods_receipt_lines_tax_rate', sql`${table.taxRate} >= 0 and ${table.taxRate} <= 1`),
    check(
      'ck_goods_receipt_lines_invoiced',
      sql`${table.invoicedQty} >= 0 and ${table.invoicedQty} <= ${table.quantity}`,
    ),
    check(
      'ck_goods_receipt_lines_returned',
      sql`${table.returnedQty} >= 0 and ${table.invoicedQty} + ${table.returnedQty} <= ${table.quantity}`,
    ),
  ],
);

/**
 * A supplier's invoice for goods that were received.
 *
 * The invoice reverses the receipt's accrual at the receipt price and books any
 * price difference to inventory, so its lines keep both the invoice price and
 * the accrued amounts they clear.
 */
export const purchaseInvoices = mysqlTable(
  'purchase_invoices',
  {
    id: char('id', { length: 36 }).primaryKey(),
    companyId: char('company_id', { length: 36 })
      .notNull()
      .references(() => companies.id),
    docNo: varchar('doc_no', { length: 32 }).notNull(),
    goodsReceiptId: char('goods_receipt_id', { length: 36 })
      .notNull()
      .references(() => goodsReceipts.id),
    purchaseOrderId: char('purchase_order_id', { length: 36 })
      .notNull()
      .references(() => purchaseOrders.id),
    supplierPartyId: char('supplier_party_id', { length: 36 })
      .notNull()
      .references(() => parties.id),
    invoiceDate: date('invoice_date', { mode: 'string' }).notNull(),
    dueDate: date('due_date', { mode: 'string' }).notNull(),
    status: varchar('status', { length: 16 }).notNull().default('draft'),
    currency: char('currency', { length: 3 }).notNull(),
    netAmount: decimal('net_amount', { precision: 19, scale: 6 }).notNull().default('0.000000'),
    taxAmount: decimal('tax_amount', { precision: 19, scale: 6 }).notNull().default('0.000000'),
    grossAmount: decimal('gross_amount', { precision: 19, scale: 6 }).notNull().default('0.000000'),
    note: varchar('note', { length: 200 }),
    postedAt: datetime('posted_at', { mode: 'date', fsp: 3 }),
    postedBy: char('posted_by', { length: 36 }),
    reversalOfId: char('reversal_of_id', { length: 36 }),
    ...timestamps(),
  },
  (table) => [
    uniqueIndex('uq_purchase_invoices_company_doc').on(table.companyId, table.docNo),
    uniqueIndex('uq_purchase_invoices_reversal').on(table.reversalOfId),
    index('idx_purchase_invoices_company_date').on(table.companyId, table.invoiceDate),
    index('idx_purchase_invoices_company_receipt').on(table.companyId, table.goodsReceiptId),
    index('idx_purchase_invoices_company_status').on(table.companyId, table.status),
    check(
      'ck_purchase_invoices_status',
      sql`${table.status} in ('draft','submitted','approved','posted','cancelled','reversed')`,
    ),
    check(
      'ck_purchase_invoices_amounts',
      sql`${table.netAmount} >= 0 and ${table.taxAmount} >= 0 and ${table.grossAmount} >= 0`,
    ),
    check('ck_purchase_invoices_due', sql`${table.dueDate} >= ${table.invoiceDate}`),
  ],
);

export const purchaseInvoiceLines = mysqlTable(
  'purchase_invoice_lines',
  {
    id: char('id', { length: 36 }).primaryKey(),
    companyId: char('company_id', { length: 36 })
      .notNull()
      .references(() => companies.id),
    purchaseInvoiceId: char('purchase_invoice_id', { length: 36 }).notNull(),
    goodsReceiptLineId: char('goods_receipt_line_id', { length: 36 }).notNull(),
    purchaseOrderLineId: char('purchase_order_line_id', { length: 36 }).notNull(),
    itemId: char('item_id', { length: 36 })
      .notNull()
      .references(() => items.id),
    lineNo: int('line_no').notNull(),
    quantity: decimal('quantity', { precision: 19, scale: 6 }).notNull(),
    unitPrice: decimal('unit_price', { precision: 19, scale: 6 }).notNull(),
    taxRate: decimal('tax_rate', { precision: 7, scale: 6 }).notNull().default('0.000000'),
    netAmount: decimal('net_amount', { precision: 19, scale: 6 }).notNull(),
    taxAmount: decimal('tax_amount', { precision: 19, scale: 6 }).notNull(),
    grossAmount: decimal('gross_amount', { precision: 19, scale: 6 }).notNull(),
    accruedNetAmount: decimal('accrued_net_amount', { precision: 19, scale: 6 }).notNull(),
    accruedTaxAmount: decimal('accrued_tax_amount', { precision: 19, scale: 6 }).notNull(),
  },
  (table) => [
    uniqueIndex('uq_purchase_invoice_lines_no').on(table.purchaseInvoiceId, table.lineNo),
    // Named by hand: the generated names run past MySQL's 64-character limit.
    foreignKey({
      name: 'fk_purchase_invoice_lines_invoice',
      columns: [table.purchaseInvoiceId],
      foreignColumns: [purchaseInvoices.id],
    }),
    foreignKey({
      name: 'fk_purchase_invoice_lines_receipt_line',
      columns: [table.goodsReceiptLineId],
      foreignColumns: [goodsReceiptLines.id],
    }),
    foreignKey({
      name: 'fk_purchase_invoice_lines_order_line',
      columns: [table.purchaseOrderLineId],
      foreignColumns: [purchaseOrderLines.id],
    }),
    index('idx_purchase_invoice_lines_receipt_line').on(table.goodsReceiptLineId),
    index('idx_purchase_invoice_lines_company_item').on(table.companyId, table.itemId),
    check('ck_purchase_invoice_lines_quantity', sql`${table.quantity} > 0`),
    check('ck_purchase_invoice_lines_price', sql`${table.unitPrice} >= 0`),
    check(
      'ck_purchase_invoice_lines_tax_rate',
      sql`${table.taxRate} >= 0 and ${table.taxRate} <= 1`,
    ),
  ],
);

/**
 * Goods going back to the supplier, drawn on a posted receipt.
 *
 * A return never touches the invoice path: it is limited to what is neither
 * invoiced nor already returned, and posting takes the accrual back out at the
 * receipt's cost.
 */
export const purchaseReturns = mysqlTable(
  'purchase_returns',
  {
    id: char('id', { length: 36 }).primaryKey(),
    companyId: char('company_id', { length: 36 })
      .notNull()
      .references(() => companies.id),
    docNo: varchar('doc_no', { length: 32 }).notNull(),
    goodsReceiptId: char('goods_receipt_id', { length: 36 })
      .notNull()
      .references(() => goodsReceipts.id),
    purchaseOrderId: char('purchase_order_id', { length: 36 })
      .notNull()
      .references(() => purchaseOrders.id),
    supplierPartyId: char('supplier_party_id', { length: 36 })
      .notNull()
      .references(() => parties.id),
    warehouseId: char('warehouse_id', { length: 36 })
      .notNull()
      .references(() => warehouses.id),
    returnDate: date('return_date', { mode: 'string' }).notNull(),
    status: varchar('status', { length: 16 }).notNull().default('draft'),
    currency: char('currency', { length: 3 }).notNull(),
    netAmount: decimal('net_amount', { precision: 19, scale: 6 }).notNull().default('0.000000'),
    taxAmount: decimal('tax_amount', { precision: 19, scale: 6 }).notNull().default('0.000000'),
    grossAmount: decimal('gross_amount', { precision: 19, scale: 6 }).notNull().default('0.000000'),
    note: varchar('note', { length: 200 }),
    postedAt: datetime('posted_at', { mode: 'date', fsp: 3 }),
    postedBy: char('posted_by', { length: 36 }),
    ...timestamps(),
  },
  (table) => [
    uniqueIndex('uq_purchase_returns_company_doc').on(table.companyId, table.docNo),
    index('idx_purchase_returns_company_date').on(table.companyId, table.returnDate),
    index('idx_purchase_returns_company_receipt').on(table.companyId, table.goodsReceiptId),
    index('idx_purchase_returns_company_status').on(table.companyId, table.status),
    check(
      'ck_purchase_returns_status',
      sql`${table.status} in ('draft','submitted','approved','posted','cancelled','reversed')`,
    ),
    check(
      'ck_purchase_returns_amounts',
      sql`${table.netAmount} >= 0 and ${table.taxAmount} >= 0 and ${table.grossAmount} >= 0`,
    ),
  ],
);

export const purchaseReturnLines = mysqlTable(
  'purchase_return_lines',
  {
    id: char('id', { length: 36 }).primaryKey(),
    companyId: char('company_id', { length: 36 })
      .notNull()
      .references(() => companies.id),
    purchaseReturnId: char('purchase_return_id', { length: 36 }).notNull(),
    goodsReceiptLineId: char('goods_receipt_line_id', { length: 36 }).notNull(),
    purchaseOrderLineId: char('purchase_order_line_id', { length: 36 }).notNull(),
    itemId: char('item_id', { length: 36 })
      .notNull()
      .references(() => items.id),
    lineNo: int('line_no').notNull(),
    quantity: decimal('quantity', { precision: 19, scale: 6 }).notNull(),
    unitPrice: decimal('unit_price', { precision: 19, scale: 6 }).notNull(),
    taxRate: decimal('tax_rate', { precision: 7, scale: 6 }).notNull().default('0.000000'),
    netAmount: decimal('net_amount', { precision: 19, scale: 6 }).notNull(),
    taxAmount: decimal('tax_amount', { precision: 19, scale: 6 }).notNull(),
    grossAmount: decimal('gross_amount', { precision: 19, scale: 6 }).notNull(),
  },
  (table) => [
    uniqueIndex('uq_purchase_return_lines_no').on(table.purchaseReturnId, table.lineNo),
    // Named by hand: the generated names run past MySQL's 64-character limit.
    foreignKey({
      name: 'fk_purchase_return_lines_return',
      columns: [table.purchaseReturnId],
      foreignColumns: [purchaseReturns.id],
    }),
    foreignKey({
      name: 'fk_purchase_return_lines_receipt_line',
      columns: [table.goodsReceiptLineId],
      foreignColumns: [goodsReceiptLines.id],
    }),
    foreignKey({
      name: 'fk_purchase_return_lines_order_line',
      columns: [table.purchaseOrderLineId],
      foreignColumns: [purchaseOrderLines.id],
    }),
    index('idx_purchase_return_lines_receipt_line').on(table.goodsReceiptLineId),
    index('idx_purchase_return_lines_company_item').on(table.companyId, table.itemId),
    check('ck_purchase_return_lines_quantity', sql`${table.quantity} > 0`),
    check('ck_purchase_return_lines_price', sql`${table.unitPrice} >= 0`),
    check(
      'ck_purchase_return_lines_tax_rate',
      sql`${table.taxRate} >= 0 and ${table.taxRate} <= 1`,
    ),
  ],
);

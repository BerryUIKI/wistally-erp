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
    ...timestamps(),
  },
  (table) => [
    uniqueIndex('uq_goods_receipts_company_doc').on(table.companyId, table.docNo),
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
  ],
);

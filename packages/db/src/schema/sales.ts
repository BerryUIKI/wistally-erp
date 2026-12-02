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
 * A sales order: what a customer ordered, at what price.
 *
 * `delivered_qty` on the line is materialized rather than summed at read time.
 * Posting a delivery locks this order's header row first, so the over-delivery
 * check sees every other delivery that committed before it.
 */
export const salesOrders = mysqlTable(
  'sales_orders',
  {
    id: char('id', { length: 36 }).primaryKey(),
    companyId: char('company_id', { length: 36 })
      .notNull()
      .references(() => companies.id),
    docNo: varchar('doc_no', { length: 32 }).notNull(),
    customerPartyId: char('customer_party_id', { length: 36 })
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
    uniqueIndex('uq_sales_orders_company_doc').on(table.companyId, table.docNo),
    index('idx_sales_orders_company_date').on(table.companyId, table.orderDate),
    index('idx_sales_orders_company_customer').on(table.companyId, table.customerPartyId),
    index('idx_sales_orders_company_status').on(table.companyId, table.status),
    check(
      'ck_sales_orders_status',
      sql`${table.status} in ('draft','submitted','approved','posted','cancelled','reversed')`,
    ),
    check(
      'ck_sales_orders_amounts',
      sql`${table.netAmount} >= 0 and ${table.taxAmount} >= 0 and ${table.grossAmount} >= 0`,
    ),
  ],
);

export const salesOrderLines = mysqlTable(
  'sales_order_lines',
  {
    id: char('id', { length: 36 }).primaryKey(),
    companyId: char('company_id', { length: 36 })
      .notNull()
      .references(() => companies.id),
    salesOrderId: char('sales_order_id', { length: 36 })
      .notNull()
      .references(() => salesOrders.id, { onDelete: 'cascade' }),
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
    deliveredQty: decimal('delivered_qty', { precision: 19, scale: 6 })
      .notNull()
      .default('0.000000'),
  },
  (table) => [
    uniqueIndex('uq_sales_order_lines_no').on(table.salesOrderId, table.lineNo),
    index('idx_sales_order_lines_company_item').on(table.companyId, table.itemId),
    check('ck_sales_order_lines_quantity', sql`${table.quantity} > 0`),
    check('ck_sales_order_lines_price', sql`${table.unitPrice} >= 0`),
    check('ck_sales_order_lines_tax_rate', sql`${table.taxRate} >= 0 and ${table.taxRate} <= 1`),
    check(
      'ck_sales_order_lines_delivered',
      sql`${table.deliveredQty} >= 0 and ${table.deliveredQty} <= ${table.quantity}`,
    ),
  ],
);

/**
 * Goods going out to a customer against an approved order.
 *
 * The lines keep the order's price at the moment of delivery, so a later price
 * change on the order cannot restate what already went out. `cost_amount` is
 * the moving average value of the goods that left; it is only known at posting.
 */
export const deliveries = mysqlTable(
  'deliveries',
  {
    id: char('id', { length: 36 }).primaryKey(),
    companyId: char('company_id', { length: 36 })
      .notNull()
      .references(() => companies.id),
    docNo: varchar('doc_no', { length: 32 }).notNull(),
    salesOrderId: char('sales_order_id', { length: 36 })
      .notNull()
      .references(() => salesOrders.id),
    customerPartyId: char('customer_party_id', { length: 36 })
      .notNull()
      .references(() => parties.id),
    warehouseId: char('warehouse_id', { length: 36 })
      .notNull()
      .references(() => warehouses.id),
    deliveryDate: date('delivery_date', { mode: 'string' }).notNull(),
    status: varchar('status', { length: 16 }).notNull().default('draft'),
    currency: char('currency', { length: 3 }).notNull(),
    netAmount: decimal('net_amount', { precision: 19, scale: 6 }).notNull().default('0.000000'),
    taxAmount: decimal('tax_amount', { precision: 19, scale: 6 }).notNull().default('0.000000'),
    grossAmount: decimal('gross_amount', { precision: 19, scale: 6 }).notNull().default('0.000000'),
    costAmount: decimal('cost_amount', { precision: 19, scale: 6 }),
    note: varchar('note', { length: 200 }),
    postedAt: datetime('posted_at', { mode: 'date', fsp: 3 }),
    postedBy: char('posted_by', { length: 36 }),
    reversalOfId: char('reversal_of_id', { length: 36 }),
    ...timestamps(),
  },
  (table) => [
    uniqueIndex('uq_deliveries_company_doc').on(table.companyId, table.docNo),
    uniqueIndex('uq_deliveries_reversal').on(table.reversalOfId),
    index('idx_deliveries_company_date').on(table.companyId, table.deliveryDate),
    index('idx_deliveries_company_order').on(table.companyId, table.salesOrderId),
    index('idx_deliveries_company_customer').on(table.companyId, table.customerPartyId),
    index('idx_deliveries_company_status').on(table.companyId, table.status),
    check(
      'ck_deliveries_status',
      sql`${table.status} in ('draft','submitted','approved','posted','cancelled','reversed')`,
    ),
    check(
      'ck_deliveries_amounts',
      sql`${table.netAmount} >= 0 and ${table.taxAmount} >= 0 and ${table.grossAmount} >= 0`,
    ),
    check('ck_deliveries_cost', sql`${table.costAmount} is null or ${table.costAmount} >= 0`),
  ],
);

export const deliveryLines = mysqlTable(
  'delivery_lines',
  {
    id: char('id', { length: 36 }).primaryKey(),
    companyId: char('company_id', { length: 36 })
      .notNull()
      .references(() => companies.id),
    deliveryId: char('delivery_id', { length: 36 })
      .notNull()
      .references(() => deliveries.id, { onDelete: 'cascade' }),
    salesOrderLineId: char('sales_order_line_id', { length: 36 })
      .notNull()
      .references(() => salesOrderLines.id),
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
    unitCost: decimal('unit_cost', { precision: 19, scale: 6 }),
    costAmount: decimal('cost_amount', { precision: 19, scale: 6 }),
    invoicedQty: decimal('invoiced_qty', { precision: 19, scale: 6 }).notNull().default('0.000000'),
    returnedQty: decimal('returned_qty', { precision: 19, scale: 6 }).notNull().default('0.000000'),
  },
  (table) => [
    uniqueIndex('uq_delivery_lines_no').on(table.deliveryId, table.lineNo),
    index('idx_delivery_lines_order_line').on(table.salesOrderLineId),
    index('idx_delivery_lines_company_item').on(table.companyId, table.itemId),
    check('ck_delivery_lines_quantity', sql`${table.quantity} > 0`),
    check('ck_delivery_lines_price', sql`${table.unitPrice} >= 0`),
    check('ck_delivery_lines_tax_rate', sql`${table.taxRate} >= 0 and ${table.taxRate} <= 1`),
    check('ck_delivery_lines_cost', sql`${table.costAmount} is null or ${table.costAmount} >= 0`),
    check(
      'ck_delivery_lines_invoiced',
      sql`${table.invoicedQty} >= 0 and ${table.invoicedQty} <= ${table.quantity}`,
    ),
    check(
      'ck_delivery_lines_returned',
      sql`${table.returnedQty} >= 0 and ${table.returnedQty} <= ${table.quantity}`,
    ),
  ],
);

/**
 * A customer's invoice for goods that were delivered.
 *
 * The cost was booked when the goods shipped, so the invoice only moves revenue,
 * output tax and the receivable. Its lines keep the price this invoice charges,
 * which may differ from the delivery's.
 */
export const salesInvoices = mysqlTable(
  'sales_invoices',
  {
    id: char('id', { length: 36 }).primaryKey(),
    companyId: char('company_id', { length: 36 })
      .notNull()
      .references(() => companies.id),
    docNo: varchar('doc_no', { length: 32 }).notNull(),
    deliveryId: char('delivery_id', { length: 36 })
      .notNull()
      .references(() => deliveries.id),
    salesOrderId: char('sales_order_id', { length: 36 })
      .notNull()
      .references(() => salesOrders.id),
    customerPartyId: char('customer_party_id', { length: 36 })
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
    uniqueIndex('uq_sales_invoices_company_doc').on(table.companyId, table.docNo),
    uniqueIndex('uq_sales_invoices_reversal').on(table.reversalOfId),
    index('idx_sales_invoices_company_date').on(table.companyId, table.invoiceDate),
    index('idx_sales_invoices_company_delivery').on(table.companyId, table.deliveryId),
    index('idx_sales_invoices_company_customer').on(table.companyId, table.customerPartyId),
    index('idx_sales_invoices_company_status').on(table.companyId, table.status),
    check(
      'ck_sales_invoices_status',
      sql`${table.status} in ('draft','submitted','approved','posted','cancelled','reversed')`,
    ),
    check(
      'ck_sales_invoices_amounts',
      sql`${table.netAmount} >= 0 and ${table.taxAmount} >= 0 and ${table.grossAmount} >= 0`,
    ),
    check('ck_sales_invoices_due', sql`${table.dueDate} >= ${table.invoiceDate}`),
  ],
);

export const salesInvoiceLines = mysqlTable(
  'sales_invoice_lines',
  {
    id: char('id', { length: 36 }).primaryKey(),
    companyId: char('company_id', { length: 36 })
      .notNull()
      .references(() => companies.id),
    salesInvoiceId: char('sales_invoice_id', { length: 36 }).notNull(),
    // The foreign key is declared by hand below, so no `.references()` here.
    deliveryLineId: char('delivery_line_id', { length: 36 }).notNull(),
    salesOrderLineId: char('sales_order_line_id', { length: 36 }).notNull(),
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
    uniqueIndex('uq_sales_invoice_lines_no').on(table.salesInvoiceId, table.lineNo),
    // Named by hand: the generated name is 63 characters, too close to MySQL's limit of 64.
    foreignKey({
      name: 'fk_sales_invoice_lines_invoice',
      columns: [table.salesInvoiceId],
      foreignColumns: [salesInvoices.id],
    }),
    foreignKey({
      name: 'fk_sales_invoice_lines_delivery_line',
      columns: [table.deliveryLineId],
      foreignColumns: [deliveryLines.id],
    }),
    foreignKey({
      name: 'fk_sales_invoice_lines_order_line',
      columns: [table.salesOrderLineId],
      foreignColumns: [salesOrderLines.id],
    }),
    index('idx_sales_invoice_lines_delivery_line').on(table.deliveryLineId),
    index('idx_sales_invoice_lines_company_item').on(table.companyId, table.itemId),
    check('ck_sales_invoice_lines_quantity', sql`${table.quantity} > 0`),
    check('ck_sales_invoice_lines_price', sql`${table.unitPrice} >= 0`),
    check('ck_sales_invoice_lines_tax_rate', sql`${table.taxRate} >= 0 and ${table.taxRate} <= 1`),
  ],
);

/**
 * Goods a customer sent back.
 *
 * A return draws on a posted delivery, limited to what was invoiced and not
 * already returned. Posting reverses revenue, output tax and the receivable
 * (rule 6) and puts the stock back at the delivery's cost (rule 6b).
 */
export const salesReturns = mysqlTable(
  'sales_returns',
  {
    id: char('id', { length: 36 }).primaryKey(),
    companyId: char('company_id', { length: 36 })
      .notNull()
      .references(() => companies.id),
    docNo: varchar('doc_no', { length: 32 }).notNull(),
    deliveryId: char('delivery_id', { length: 36 })
      .notNull()
      .references(() => deliveries.id),
    salesOrderId: char('sales_order_id', { length: 36 })
      .notNull()
      .references(() => salesOrders.id),
    customerPartyId: char('customer_party_id', { length: 36 })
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
    uniqueIndex('uq_sales_returns_company_doc').on(table.companyId, table.docNo),
    index('idx_sales_returns_company_date').on(table.companyId, table.returnDate),
    index('idx_sales_returns_company_delivery').on(table.companyId, table.deliveryId),
    index('idx_sales_returns_company_customer').on(table.companyId, table.customerPartyId),
    index('idx_sales_returns_company_status').on(table.companyId, table.status),
    check(
      'ck_sales_returns_status',
      sql`${table.status} in ('draft','submitted','approved','posted','cancelled','reversed')`,
    ),
    check(
      'ck_sales_returns_amounts',
      sql`${table.netAmount} >= 0 and ${table.taxAmount} >= 0 and ${table.grossAmount} >= 0`,
    ),
  ],
);

export const salesReturnLines = mysqlTable(
  'sales_return_lines',
  {
    id: char('id', { length: 36 }).primaryKey(),
    companyId: char('company_id', { length: 36 })
      .notNull()
      .references(() => companies.id),
    salesReturnId: char('sales_return_id', { length: 36 }).notNull(),
    deliveryLineId: char('delivery_line_id', { length: 36 }).notNull(),
    salesOrderLineId: char('sales_order_line_id', { length: 36 }).notNull(),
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
    uniqueIndex('uq_sales_return_lines_no').on(table.salesReturnId, table.lineNo),
    // Named by hand: the generated names would run past MySQL's 64-character limit.
    foreignKey({
      name: 'fk_sales_return_lines_return',
      columns: [table.salesReturnId],
      foreignColumns: [salesReturns.id],
    }),
    foreignKey({
      name: 'fk_sales_return_lines_delivery_line',
      columns: [table.deliveryLineId],
      foreignColumns: [deliveryLines.id],
    }),
    foreignKey({
      name: 'fk_sales_return_lines_order_line',
      columns: [table.salesOrderLineId],
      foreignColumns: [salesOrderLines.id],
    }),
    index('idx_sales_return_lines_delivery_line').on(table.deliveryLineId),
    index('idx_sales_return_lines_company_item').on(table.companyId, table.itemId),
    check('ck_sales_return_lines_quantity', sql`${table.quantity} > 0`),
    check('ck_sales_return_lines_price', sql`${table.unitPrice} >= 0`),
    check('ck_sales_return_lines_tax_rate', sql`${table.taxRate} >= 0 and ${table.taxRate} <= 1`),
  ],
);

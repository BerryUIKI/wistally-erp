import { sql } from 'drizzle-orm';
import {
  char,
  check,
  date,
  datetime,
  decimal,
  index,
  int,
  mysqlTable,
  uniqueIndex,
  varchar,
} from 'drizzle-orm/mysql-core';

import { companies } from './common.js';
import { parties } from './party.js';

const timestamps = () => ({
  createdAt: datetime('created_at', { mode: 'date', fsp: 3 }).notNull(),
  createdBy: char('created_by', { length: 36 }).notNull(),
  updatedAt: datetime('updated_at', { mode: 'date', fsp: 3 }).notNull(),
  updatedBy: char('updated_by', { length: 36 }).notNull(),
  version: int('version').notNull().default(1),
});

/**
 * One amount owed or due, opened by a posted invoice.
 *
 * This is the single source of truth for receivables and payables
 * (`docs/03 §4.1`). `remaining_amount` is kept on the row, and the check
 * constraints make the three amounts impossible to disagree.
 */
export const openItems = mysqlTable(
  'open_items',
  {
    id: char('id', { length: 36 }).primaryKey(),
    companyId: char('company_id', { length: 36 })
      .notNull()
      .references(() => companies.id),
    partyId: char('party_id', { length: 36 })
      .notNull()
      .references(() => parties.id),
    type: varchar('type', { length: 16 }).notNull(),
    sourceType: varchar('source_type', { length: 24 }).notNull(),
    sourceId: char('source_id', { length: 36 }).notNull(),
    sourceNo: varchar('source_no', { length: 32 }).notNull(),
    docDate: date('doc_date', { mode: 'string' }).notNull(),
    dueDate: date('due_date', { mode: 'string' }).notNull(),
    currency: char('currency', { length: 3 }).notNull(),
    totalAmount: decimal('total_amount', { precision: 19, scale: 6 }).notNull(),
    settledAmount: decimal('settled_amount', { precision: 19, scale: 6 })
      .notNull()
      .default('0.000000'),
    remainingAmount: decimal('remaining_amount', { precision: 19, scale: 6 }).notNull(),
    status: varchar('status', { length: 16 }).notNull().default('open'),
    ...timestamps(),
  },
  (table) => [
    uniqueIndex('uq_open_items_company_source').on(
      table.companyId,
      table.sourceType,
      table.sourceId,
    ),
    index('idx_open_items_company_type_due').on(table.companyId, table.type, table.dueDate),
    index('idx_open_items_company_party').on(table.companyId, table.partyId),
    check('ck_open_items_type', sql`${table.type} in ('receivable','payable')`),
    check(
      'ck_open_items_source_type',
      sql`${table.sourceType} in ('sales_invoice','purchase_invoice','credit_note')`,
    ),
    check(
      'ck_open_items_status',
      sql`${table.status} in ('open','partial','settled','written_off')`,
    ),
    check('ck_open_items_amounts', sql`${table.totalAmount} >= 0 and ${table.settledAmount} >= 0`),
    check('ck_open_items_settled', sql`${table.settledAmount} <= ${table.totalAmount}`),
    check(
      'ck_open_items_remaining',
      sql`${table.remainingAmount} = ${table.totalAmount} - ${table.settledAmount}`,
    ),
    check('ck_open_items_due', sql`${table.dueDate} >= ${table.docDate}`),
  ],
);

/**
 * Money received from a customer (rule 7).
 *
 * The document carries the cash movement only; allocations decide which
 * invoices the money settles and live in their own table.
 */
export const receipts = mysqlTable(
  'receipts',
  {
    id: char('id', { length: 36 }).primaryKey(),
    companyId: char('company_id', { length: 36 })
      .notNull()
      .references(() => companies.id),
    docNo: varchar('doc_no', { length: 32 }).notNull(),
    customerPartyId: char('customer_party_id', { length: 36 })
      .notNull()
      .references(() => parties.id),
    receiptDate: date('receipt_date', { mode: 'string' }).notNull(),
    method: varchar('method', { length: 16 }).notNull(),
    currency: char('currency', { length: 3 }).notNull(),
    amount: decimal('amount', { precision: 19, scale: 6 }).notNull(),
    reference: varchar('reference', { length: 100 }),
    note: varchar('note', { length: 200 }),
    status: varchar('status', { length: 16 }).notNull().default('draft'),
    postedAt: datetime('posted_at', { mode: 'date', fsp: 3 }),
    postedBy: char('posted_by', { length: 36 }),
    reversalOfId: char('reversal_of_id', { length: 36 }),
    ...timestamps(),
  },
  (table) => [
    uniqueIndex('uq_receipts_company_doc').on(table.companyId, table.docNo),
    uniqueIndex('uq_receipts_reversal').on(table.reversalOfId),
    index('idx_receipts_company_date').on(table.companyId, table.receiptDate),
    index('idx_receipts_company_customer').on(table.companyId, table.customerPartyId),
    index('idx_receipts_company_status').on(table.companyId, table.status),
    check(
      'ck_receipts_status',
      sql`${table.status} in ('draft','submitted','approved','posted','cancelled','reversed')`,
    ),
    check('ck_receipts_method', sql`${table.method} in ('bank','cash')`),
    check('ck_receipts_amount', sql`${table.amount} > 0`),
  ],
);

/** Money paid to a supplier (rule 8). Mirrors `receipts`. */
export const payments = mysqlTable(
  'payments',
  {
    id: char('id', { length: 36 }).primaryKey(),
    companyId: char('company_id', { length: 36 })
      .notNull()
      .references(() => companies.id),
    docNo: varchar('doc_no', { length: 32 }).notNull(),
    supplierPartyId: char('supplier_party_id', { length: 36 })
      .notNull()
      .references(() => parties.id),
    paymentDate: date('payment_date', { mode: 'string' }).notNull(),
    method: varchar('method', { length: 16 }).notNull(),
    currency: char('currency', { length: 3 }).notNull(),
    amount: decimal('amount', { precision: 19, scale: 6 }).notNull(),
    reference: varchar('reference', { length: 100 }),
    note: varchar('note', { length: 200 }),
    status: varchar('status', { length: 16 }).notNull().default('draft'),
    postedAt: datetime('posted_at', { mode: 'date', fsp: 3 }),
    postedBy: char('posted_by', { length: 36 }),
    reversalOfId: char('reversal_of_id', { length: 36 }),
    ...timestamps(),
  },
  (table) => [
    uniqueIndex('uq_payments_company_doc').on(table.companyId, table.docNo),
    uniqueIndex('uq_payments_reversal').on(table.reversalOfId),
    index('idx_payments_company_date').on(table.companyId, table.paymentDate),
    index('idx_payments_company_supplier').on(table.companyId, table.supplierPartyId),
    index('idx_payments_company_status').on(table.companyId, table.status),
    check(
      'ck_payments_status',
      sql`${table.status} in ('draft','submitted','approved','posted','cancelled','reversed')`,
    ),
    check('ck_payments_method', sql`${table.method} in ('bank','cash')`),
    check('ck_payments_amount', sql`${table.amount} > 0`),
  ],
);

/**
 * Part of a receipt or payment applied to one open item (`docs/03 §4.2`).
 *
 * Exactly one owner column is set. Un-allocating deletes the row and restores
 * the open item; the ledger never changes because the cash document already
 * booked the whole amount.
 */
export const allocations = mysqlTable(
  'allocations',
  {
    id: char('id', { length: 36 }).primaryKey(),
    companyId: char('company_id', { length: 36 })
      .notNull()
      .references(() => companies.id),
    receiptId: char('receipt_id', { length: 36 }).references(() => receipts.id),
    paymentId: char('payment_id', { length: 36 }).references(() => payments.id),
    openItemId: char('open_item_id', { length: 36 })
      .notNull()
      .references(() => openItems.id),
    amount: decimal('amount', { precision: 19, scale: 6 }).notNull(),
    createdAt: datetime('created_at', { mode: 'date', fsp: 3 }).notNull(),
    createdBy: char('created_by', { length: 36 }).notNull(),
  },
  (table) => [
    uniqueIndex('uq_allocations_receipt_item').on(table.receiptId, table.openItemId),
    uniqueIndex('uq_allocations_payment_item').on(table.paymentId, table.openItemId),
    index('idx_allocations_company_open_item').on(table.companyId, table.openItemId),
    check(
      'ck_allocations_owner',
      sql`(${table.receiptId} is not null) + (${table.paymentId} is not null) = 1`,
    ),
    check('ck_allocations_amount', sql`${table.amount} > 0`),
  ],
);

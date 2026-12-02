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

import type {
  OrphanJournalEntryRow,
  ReconciliationCheckResult,
  ReconciliationReportProps,
  ReconciliationRepository,
  ReconciliationTrigger,
  StaleApprovalRow,
  UnbalancedJournalEntryRow,
} from '@wistally/domain';
import type { Tx } from '@wistally/kernel';
import { type SQL, and, desc, eq, isNotNull, isNull, lt, sql } from 'drizzle-orm';
import { alias, unionAll } from 'drizzle-orm/mysql-core';

import type { Database } from '../client.js';
import { journalEntries, ledgerEntries } from '../schema/accounting.js';
import { allocations, openItems, payments, receipts } from '../schema/arap.js';
import { inventoryBalances } from '../schema/inventory.js';
import { fiscalPeriods } from '../schema/org.js';
import { reconciliationReports } from '../schema/platform.js';
import { goodsReceipts, purchaseInvoices, purchaseReturns } from '../schema/purchasing.js';
import { deliveries, salesInvoices, salesReturns } from '../schema/sales.js';
import { asDb } from './tx.js';

type ReportRow = typeof reconciliationReports.$inferSelect;

function toReport(row: ReportRow): ReconciliationReportProps {
  return {
    id: row.id,
    companyId: row.companyId,
    runAt: row.runAt,
    trigger: row.trigger as ReconciliationTrigger,
    status: row.status as 'passed' | 'failed',
    checks: row.checks as ReconciliationCheckResult[],
    durationMs: row.durationMs,
    runBy: row.runBy,
    createdAt: row.createdAt,
  };
}

export class DrizzleReconciliationRepository implements ReconciliationRepository {
  async unbalancedEntries(
    tx: Tx,
    companyId: string,
    limit: number,
  ): Promise<UnbalancedJournalEntryRow[]> {
    const debit = sql<string>`coalesce(sum(${ledgerEntries.debitAmount}), 0)`;
    const credit = sql<string>`coalesce(sum(${ledgerEntries.creditAmount}), 0)`;

    const rows = await asDb(tx)
      .select({
        journalEntryId: journalEntries.id,
        docNo: sql<string>`coalesce(${journalEntries.docNo}, '—')`,
        debitTotal: debit,
        creditTotal: credit,
      })
      .from(journalEntries)
      .leftJoin(ledgerEntries, eq(ledgerEntries.journalEntryId, journalEntries.id))
      .where(eq(journalEntries.companyId, companyId))
      .groupBy(journalEntries.id, journalEntries.docNo)
      .having(sql`${debit} <> ${credit}`)
      .limit(limit);

    return rows;
  }

  async inventoryValueTotal(tx: Tx, companyId: string): Promise<string> {
    const [row] = await asDb(tx)
      .select({
        total: sql<string>`coalesce(sum(${inventoryBalances.totalValue}), 0)`,
      })
      .from(inventoryBalances)
      .where(eq(inventoryBalances.companyId, companyId));
    return String(row?.total ?? '0');
  }

  async openItemTotal(
    tx: Tx,
    companyId: string,
    type: 'receivable' | 'payable',
    currency: string,
  ): Promise<string> {
    const [row] = await asDb(tx)
      .select({
        total: sql<string>`coalesce(sum(${openItems.remainingAmount}), 0)`,
      })
      .from(openItems)
      .where(
        and(
          eq(openItems.companyId, companyId),
          eq(openItems.type, type),
          eq(openItems.currency, currency),
        ),
      );
    return String(row?.total ?? '0');
  }

  async unappliedCashTotal(
    tx: Tx,
    companyId: string,
    kind: 'receipt' | 'payment',
    currency: string,
  ): Promise<string> {
    const db: Database = asDb(tx);
    const table = kind === 'receipt' ? receipts : payments;
    const ownerColumn = kind === 'receipt' ? allocations.receiptId : allocations.paymentId;

    const allocated = db
      .select({
        ownerId: ownerColumn,
        total: sql<string>`sum(${allocations.amount})`.as('total'),
      })
      .from(allocations)
      .where(isNotNull(ownerColumn))
      .groupBy(ownerColumn)
      .as('allocated');

    const [row] = await db
      .select({
        total: sql<string>`coalesce(sum(${table.amount} - coalesce(${allocated.total}, 0)), 0)`,
      })
      .from(table)
      .leftJoin(allocated, eq(allocated.ownerId, table.id))
      .where(
        and(
          eq(table.companyId, companyId),
          eq(table.status, 'posted'),
          isNull(table.reversalOfId),
          eq(table.currency, currency),
        ),
      );
    return String(row?.total ?? '0');
  }

  async staleApprovals(
    tx: Tx,
    companyId: string,
    before: Date,
    limit: number,
  ): Promise<StaleApprovalRow[]> {
    const db: Database = asDb(tx);

    const groups = await Promise.all([
      db
        .select({
          docType: sql<string>`'goods_receipt'`,
          docNo: goodsReceipts.docNo,
          approvedAt: goodsReceipts.updatedAt,
        })
        .from(goodsReceipts)
        .where(
          and(
            eq(goodsReceipts.companyId, companyId),
            eq(goodsReceipts.status, 'approved'),
            lt(goodsReceipts.updatedAt, before),
          ),
        )
        .limit(limit),
      db
        .select({
          docType: sql<string>`'purchase_invoice'`,
          docNo: purchaseInvoices.docNo,
          approvedAt: purchaseInvoices.updatedAt,
        })
        .from(purchaseInvoices)
        .where(
          and(
            eq(purchaseInvoices.companyId, companyId),
            eq(purchaseInvoices.status, 'approved'),
            lt(purchaseInvoices.updatedAt, before),
          ),
        )
        .limit(limit),
      db
        .select({
          docType: sql<string>`'delivery'`,
          docNo: deliveries.docNo,
          approvedAt: deliveries.updatedAt,
        })
        .from(deliveries)
        .where(
          and(
            eq(deliveries.companyId, companyId),
            eq(deliveries.status, 'approved'),
            lt(deliveries.updatedAt, before),
          ),
        )
        .limit(limit),
      db
        .select({
          docType: sql<string>`'sales_invoice'`,
          docNo: salesInvoices.docNo,
          approvedAt: salesInvoices.updatedAt,
        })
        .from(salesInvoices)
        .where(
          and(
            eq(salesInvoices.companyId, companyId),
            eq(salesInvoices.status, 'approved'),
            lt(salesInvoices.updatedAt, before),
          ),
        )
        .limit(limit),
      // Receipts and payments keep no approved_at; nothing writes them after
      // approval until posting, so updated_at is the approval time.
      db
        .select({
          docType: sql<string>`'receipt'`,
          docNo: receipts.docNo,
          approvedAt: receipts.updatedAt,
        })
        .from(receipts)
        .where(
          and(
            eq(receipts.companyId, companyId),
            eq(receipts.status, 'approved'),
            lt(receipts.updatedAt, before),
          ),
        )
        .limit(limit),
      db
        .select({
          docType: sql<string>`'payment'`,
          docNo: payments.docNo,
          approvedAt: payments.updatedAt,
        })
        .from(payments)
        .where(
          and(
            eq(payments.companyId, companyId),
            eq(payments.status, 'approved'),
            lt(payments.updatedAt, before),
          ),
        )
        .limit(limit),
    ]);

    return groups
      .flat()
      .filter((row): row is StaleApprovalRow => row.approvedAt !== null)
      .sort((left, right) => left.approvedAt.getTime() - right.approvedAt.getTime())
      .slice(0, limit);
  }

  async orphanJournalEntries(
    tx: Tx,
    companyId: string,
    limit: number,
  ): Promise<OrphanJournalEntryRow[]> {
    const db: Database = asDb(tx);
    const original = alias(journalEntries, 'original_entry');
    const columns = {
      docNo: sql<string>`coalesce(${journalEntries.docNo}, '—')`,
      sourceType: sql<string>`${journalEntries.sourceType}`,
      sourceId: sql<string>`${journalEntries.sourceId}`,
    };
    const scoped = (sourceType: string, missing: SQL): SQL =>
      and(
        eq(journalEntries.companyId, companyId),
        eq(journalEntries.sourceType, sourceType),
        missing,
      ) as SQL;

    const rows = await unionAll(
      db
        .select(columns)
        .from(journalEntries)
        .leftJoin(goodsReceipts, eq(goodsReceipts.id, journalEntries.sourceId))
        .where(scoped('goods_receipt', isNull(goodsReceipts.id))),
      db
        .select(columns)
        .from(journalEntries)
        .leftJoin(purchaseInvoices, eq(purchaseInvoices.id, journalEntries.sourceId))
        .where(scoped('purchase_invoice', isNull(purchaseInvoices.id))),
      db
        .select(columns)
        .from(journalEntries)
        .leftJoin(purchaseReturns, eq(purchaseReturns.id, journalEntries.sourceId))
        .where(scoped('purchase_return', isNull(purchaseReturns.id))),
      db
        .select(columns)
        .from(journalEntries)
        .leftJoin(deliveries, eq(deliveries.id, journalEntries.sourceId))
        .where(scoped('delivery', isNull(deliveries.id))),
      db
        .select(columns)
        .from(journalEntries)
        .leftJoin(salesInvoices, eq(salesInvoices.id, journalEntries.sourceId))
        .where(scoped('sales_invoice', isNull(salesInvoices.id))),
      db
        .select(columns)
        .from(journalEntries)
        .leftJoin(salesReturns, eq(salesReturns.id, journalEntries.sourceId))
        .where(scoped('sales_return', isNull(salesReturns.id))),
      db
        .select(columns)
        .from(journalEntries)
        .leftJoin(receipts, eq(receipts.id, journalEntries.sourceId))
        .where(scoped('receipt', isNull(receipts.id))),
      db
        .select(columns)
        .from(journalEntries)
        .leftJoin(payments, eq(payments.id, journalEntries.sourceId))
        .where(scoped('payment', isNull(payments.id))),
      db
        .select(columns)
        .from(journalEntries)
        .leftJoin(original, eq(original.id, journalEntries.sourceId))
        .where(scoped('journal_reversal', isNull(original.id))),
      db
        .select(columns)
        .from(journalEntries)
        .leftJoin(fiscalPeriods, eq(fiscalPeriods.id, journalEntries.sourceId))
        .where(scoped('period_close', isNull(fiscalPeriods.id))),
    ).limit(limit);

    return rows;
  }

  async insertReport(tx: Tx, report: ReconciliationReportProps): Promise<void> {
    await asDb(tx)
      .insert(reconciliationReports)
      .values({
        id: report.id,
        companyId: report.companyId,
        runAt: report.runAt,
        trigger: report.trigger,
        status: report.status,
        checks: [...report.checks],
        durationMs: report.durationMs,
        runBy: report.runBy,
        createdAt: report.createdAt,
      });
  }

  async latestReport(tx: Tx, companyId: string): Promise<ReconciliationReportProps | null> {
    const rows = await asDb(tx)
      .select()
      .from(reconciliationReports)
      .where(eq(reconciliationReports.companyId, companyId))
      .orderBy(desc(reconciliationReports.runAt), desc(reconciliationReports.createdAt))
      .limit(1);
    const row = rows[0];
    return row ? toReport(row) : null;
  }

  async listReports(
    tx: Tx,
    companyId: string,
    limit: number,
  ): Promise<ReconciliationReportProps[]> {
    const rows = await asDb(tx)
      .select()
      .from(reconciliationReports)
      .where(eq(reconciliationReports.companyId, companyId))
      .orderBy(desc(reconciliationReports.runAt), desc(reconciliationReports.createdAt))
      .limit(limit);
    return rows.map(toReport);
  }
}

import type {
  AccountLinesFilter,
  AccountTotalsRow,
  LedgerDetailRow,
  LedgerEntryProps,
  LedgerRange,
  LedgerRepository,
} from '@wistally/domain';
import type { Tx } from '@wistally/kernel';
import { and, eq, gte, lte, sql } from 'drizzle-orm';

import { journalEntries, ledgerEntries } from '../schema/accounting.js';
import { asDb } from './tx.js';

export class DrizzleLedgerRepository implements LedgerRepository {
  async append(tx: Tx, entries: readonly LedgerEntryProps[]): Promise<void> {
    if (entries.length === 0) {
      return;
    }
    await asDb(tx)
      .insert(ledgerEntries)
      .values(
        entries.map((entry) => ({
          id: entry.id,
          companyId: entry.companyId,
          journalEntryId: entry.journalEntryId,
          lineNo: entry.lineNo,
          accountId: entry.accountId,
          periodId: entry.periodId,
          entryDate: entry.entryDate,
          debitAmount: entry.debitAmount.toStorageString(),
          creditAmount: entry.creditAmount.toStorageString(),
          createdAt: entry.createdAt,
          createdBy: entry.createdBy,
        })),
      );
  }

  async totalsByAccount(
    tx: Tx,
    companyId: string,
    range: LedgerRange,
  ): Promise<AccountTotalsRow[]> {
    const conditions = [eq(ledgerEntries.companyId, companyId)];
    if (range.from !== null) {
      conditions.push(gte(ledgerEntries.entryDate, range.from));
    }
    if (range.to !== null) {
      conditions.push(lte(ledgerEntries.entryDate, range.to));
    }

    const rows = await asDb(tx)
      .select({
        accountId: ledgerEntries.accountId,
        debitTotal: sql<string>`sum(${ledgerEntries.debitAmount})`.as('debit_total'),
        creditTotal: sql<string>`sum(${ledgerEntries.creditAmount})`.as('credit_total'),
      })
      .from(ledgerEntries)
      .where(and(...conditions))
      .groupBy(ledgerEntries.accountId);

    return rows.map((row) => ({
      accountId: row.accountId,
      debitTotal: String(row.debitTotal),
      creditTotal: String(row.creditTotal),
    }));
  }

  async balanceBefore(
    tx: Tx,
    companyId: string,
    accountId: string,
    before: string,
  ): Promise<string> {
    const rows = await asDb(tx)
      .select({
        balance: sql<string>`coalesce(sum(${ledgerEntries.debitAmount} - ${ledgerEntries.creditAmount}), 0)`,
      })
      .from(ledgerEntries)
      .where(
        and(
          eq(ledgerEntries.companyId, companyId),
          eq(ledgerEntries.accountId, accountId),
          sql`${ledgerEntries.entryDate} < ${before}`,
        ),
      );
    return String(rows[0]?.balance ?? '0');
  }

  async linesForAccount(
    tx: Tx,
    companyId: string,
    accountId: string,
    filter: AccountLinesFilter,
  ): Promise<LedgerDetailRow[]> {
    // The running total is a window function, evaluated before LIMIT, so a
    // truncated result still carries the correct cumulative balance.
    const running =
      sql<string>`sum(${ledgerEntries.debitAmount} - ${ledgerEntries.creditAmount}) over (order by ${ledgerEntries.entryDate}, ${journalEntries.docNo}, ${ledgerEntries.lineNo} rows between unbounded preceding and current row)`.as(
        'running_balance',
      );

    const rows = await asDb(tx)
      .select({
        journalEntryId: ledgerEntries.journalEntryId,
        docNo: journalEntries.docNo,
        entryDate: ledgerEntries.entryDate,
        memo: journalEntries.memo,
        lineNo: ledgerEntries.lineNo,
        debit: ledgerEntries.debitAmount,
        credit: ledgerEntries.creditAmount,
        runningBalance: running,
      })
      .from(ledgerEntries)
      .innerJoin(journalEntries, eq(journalEntries.id, ledgerEntries.journalEntryId))
      .where(
        and(
          eq(ledgerEntries.companyId, companyId),
          eq(ledgerEntries.accountId, accountId),
          gte(ledgerEntries.entryDate, filter.from),
          lte(ledgerEntries.entryDate, filter.to),
        ),
      )
      .orderBy(ledgerEntries.entryDate, journalEntries.docNo, ledgerEntries.lineNo)
      .limit(filter.limit);

    return rows.map((row) => ({
      journalEntryId: row.journalEntryId,
      docNo: row.docNo,
      entryDate: row.entryDate,
      memo: row.memo,
      lineNo: row.lineNo,
      debit: String(row.debit),
      credit: String(row.credit),
      runningBalance: String(row.runningBalance),
    }));
  }
}

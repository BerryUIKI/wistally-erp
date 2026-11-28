import type { Tx } from '@wistally/kernel';

import type { LedgerEntryProps } from '../model/ledger-entry.js';

/** A half-open reading window. Null means unbounded on that side. */
export interface LedgerRange {
  readonly from: string | null;
  readonly to: string | null;
}

/** One account's debit and credit movement over a range, as stored. */
export interface AccountTotalsRow {
  readonly accountId: string;
  /** Six-decimal decimal strings; a reversing entry makes them negative. */
  readonly debitTotal: string;
  readonly creditTotal: string;
}

export interface AccountLinesFilter {
  readonly from: string;
  readonly to: string;
  readonly limit: number;
}

/** A ledger row joined with the journal entry header a detail report shows. */
export interface LedgerDetailRow {
  readonly journalEntryId: string;
  readonly docNo: string | null;
  readonly entryDate: string;
  readonly memo: string;
  readonly lineNo: number;
  readonly debit: string;
  readonly credit: string;
  /** Cumulative debit − credit from the first line of the window up to this one. */
  readonly runningBalance: string;
}

/**
 * Append-only. Corrections are reversing rows, never edits.
 *
 * The read side aggregates in SQL rather than in TypeScript: a report must not
 * pull every ledger row into memory to add it up.
 */
export interface LedgerRepository {
  append(tx: Tx, entries: readonly LedgerEntryProps[]): Promise<void>;
  /**
   * Totals per account. Accounts with no movement in the range are absent,
   * so a report joins against the chart rather than the other way around.
   */
  totalsByAccount(tx: Tx, companyId: string, range: LedgerRange): Promise<AccountTotalsRow[]>;
  /** debit − credit for everything dated strictly before `before`. */
  balanceBefore(tx: Tx, companyId: string, accountId: string, before: string): Promise<string>;
  /** Detail lines in posting order; `runningBalance` starts from zero, not the opening balance. */
  linesForAccount(
    tx: Tx,
    companyId: string,
    accountId: string,
    filter: AccountLinesFilter,
  ): Promise<LedgerDetailRow[]>;
}

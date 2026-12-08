import type { Tx } from '@wistally/kernel';

import type { OpenItemType } from '../../arap/model/open-item.js';

/** The eight checks of `docs/03 §9`, in display order. */
export const RECONCILIATION_CHECK_KEYS = [
  'debits_credits',
  'inventory_quantity',
  'inventory_value',
  'ar_balance',
  'ap_balance',
  'balance_sheet',
  'stale_approvals',
  'orphan_entries',
] as const;

export type ReconciliationCheckKey = (typeof RECONCILIATION_CHECK_KEYS)[number];

export type ReconciliationCheckStatus = 'passed' | 'failed';

export type ReconciliationTrigger = 'worker' | 'manual';

export type ReconciliationReportStatus = 'passed' | 'failed';

/**
 * One check's outcome, stored as JSON on the report.
 *
 * Counts and money alike travel as display strings: the panel shows them
 * verbatim and nothing downstream recalculates them.
 */
export interface ReconciliationCheckResult {
  readonly key: ReconciliationCheckKey;
  readonly title: string;
  readonly status: ReconciliationCheckStatus;
  readonly expected: string;
  readonly observed: string;
  readonly difference: string | null;
  readonly details: readonly string[];
}

export interface ReconciliationReportProps {
  readonly id: string;
  readonly companyId: string;
  readonly runAt: Date;
  readonly trigger: ReconciliationTrigger;
  readonly status: ReconciliationReportStatus;
  readonly checks: readonly ReconciliationCheckResult[];
  readonly durationMs: number;
  /** A user id for a manual run, `worker-<pid>` for the nightly job. */
  readonly runBy: string;
  readonly createdAt: Date;
}

/** A journal entry whose debits and credits disagree. */
export interface UnbalancedJournalEntryRow {
  readonly journalEntryId: string;
  readonly docNo: string;
  readonly debitTotal: string;
  readonly creditTotal: string;
}

/** A document approved long ago and still not posted. */
export interface StaleApprovalRow {
  readonly docType: string;
  readonly docNo: string;
  readonly approvedAt: Date;
}

/** A journal entry whose source document no longer exists. */
export interface OrphanJournalEntryRow {
  readonly docNo: string;
  readonly sourceType: string;
  readonly sourceId: string;
}

/**
 * The read side the reconciliation checks need, plus where their results are
 * stored.
 *
 * The checks span accounting, inventory and AR/AP, so this port is deliberately
 * cross-cutting: it is the integrity boundary, not a module repository.
 */
export interface ReconciliationRepository {
  unbalancedEntries(tx: Tx, companyId: string, limit: number): Promise<UnbalancedJournalEntryRow[]>;

  /** `SUM(inventory_balances.total_value)`; inventory is valued in the base currency. */
  inventoryValueTotal(tx: Tx, companyId: string): Promise<string>;

  /** `SUM(open_items.remaining_amount)` for a type and currency. */
  openItemTotal(tx: Tx, companyId: string, type: OpenItemType, currency: string): Promise<string>;

  /**
   * Posted, non-reversal receipts or payments not yet allocated.
   *
   * Posting a cash document moves the control account at once, while the open
   * item only moves on allocation, so the AR/AP checks subtract this.
   */
  unappliedCashTotal(
    tx: Tx,
    companyId: string,
    kind: 'receipt' | 'payment',
    currency: string,
  ): Promise<string>;

  staleApprovals(
    tx: Tx,
    companyId: string,
    before: Date,
    limit: number,
  ): Promise<StaleApprovalRow[]>;

  orphanJournalEntries(tx: Tx, companyId: string, limit: number): Promise<OrphanJournalEntryRow[]>;

  insertReport(tx: Tx, report: ReconciliationReportProps): Promise<void>;
  latestReport(tx: Tx, companyId: string): Promise<ReconciliationReportProps | null>;
  listReports(tx: Tx, companyId: string, limit: number): Promise<ReconciliationReportProps[]>;
}

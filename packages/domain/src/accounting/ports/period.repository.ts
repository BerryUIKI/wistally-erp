import type { Tx } from '@wistally/kernel';

import type { FiscalPeriod, FiscalPeriodStatus } from '../../org/model/fiscal-period.js';

export interface FiscalPeriodSummary {
  readonly id: string;
  readonly fiscalYear: number;
  readonly periodNo: number;
  readonly startDate: string;
  readonly endDate: string;
  readonly status: string;
}

/**
 * Reads and advances the fiscal periods seeded and maintained by the
 * organization module.
 *
 * `lockById` is the only method that takes a row lock: it exists for the one
 * place that has to serialise, the close transaction.
 */
export interface PeriodRepository {
  /** The period containing the company-local business date, if any. */
  findByDate(tx: Tx, companyId: string, date: string): Promise<FiscalPeriodSummary | null>;
  findById(tx: Tx, companyId: string, id: string): Promise<FiscalPeriod | null>;
  /** Ordered by start date, oldest first. */
  list(tx: Tx, companyId: string): Promise<FiscalPeriod[]>;
  /** `SELECT ... FOR UPDATE`. Only the close transaction may call this. */
  lockById(tx: Tx, companyId: string, id: string): Promise<FiscalPeriod | null>;
  /** False means the row no longer held `expected`; another writer got there first. */
  setStatus(tx: Tx, period: FiscalPeriod, expected: FiscalPeriodStatus): Promise<boolean>;
}

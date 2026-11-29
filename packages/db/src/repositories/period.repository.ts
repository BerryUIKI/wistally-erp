import type { FiscalPeriod, FiscalPeriodSummary, PeriodRepository } from '@wistally/domain';
import { FiscalPeriod as FiscalPeriodModel, isFiscalPeriodStatus } from '@wistally/domain';
import type { Tx } from '@wistally/kernel';
import { and, asc, eq, gte, lte } from 'drizzle-orm';

import { fiscalPeriods } from '../schema/org.js';
import { asDb } from './tx.js';

type PeriodRow = typeof fiscalPeriods.$inferSelect;

/** The columns posting needs; it reads a period on every write. */
const summaryColumns = {
  id: fiscalPeriods.id,
  fiscalYear: fiscalPeriods.fiscalYear,
  periodNo: fiscalPeriods.periodNo,
  startDate: fiscalPeriods.startDate,
  endDate: fiscalPeriods.endDate,
  status: fiscalPeriods.status,
};

function toPeriod(row: PeriodRow): FiscalPeriod {
  if (!isFiscalPeriodStatus(row.status)) {
    throw new Error(`fiscal period ${row.id} has an unknown status "${row.status}"`);
  }
  return FiscalPeriodModel.rehydrate({
    id: row.id,
    companyId: row.companyId,
    fiscalYear: row.fiscalYear,
    periodNo: row.periodNo,
    startDate: row.startDate,
    endDate: row.endDate,
    status: row.status,
  });
}

export class DrizzlePeriodRepository implements PeriodRepository {
  async findByDate(tx: Tx, companyId: string, date: string): Promise<FiscalPeriodSummary | null> {
    const rows = await asDb(tx)
      .select(summaryColumns)
      .from(fiscalPeriods)
      .where(
        and(
          eq(fiscalPeriods.companyId, companyId),
          lte(fiscalPeriods.startDate, date),
          gte(fiscalPeriods.endDate, date),
        ),
      )
      .orderBy(asc(fiscalPeriods.startDate))
      .limit(1);
    return rows[0] ?? null;
  }

  async findById(tx: Tx, companyId: string, id: string): Promise<FiscalPeriod | null> {
    const rows = await asDb(tx)
      .select()
      .from(fiscalPeriods)
      .where(and(eq(fiscalPeriods.companyId, companyId), eq(fiscalPeriods.id, id)))
      .limit(1);
    const row = rows[0];
    return row ? toPeriod(row) : null;
  }

  async list(tx: Tx, companyId: string): Promise<FiscalPeriod[]> {
    const rows = await asDb(tx)
      .select()
      .from(fiscalPeriods)
      .where(eq(fiscalPeriods.companyId, companyId))
      .orderBy(asc(fiscalPeriods.startDate));
    return rows.map(toPeriod);
  }

  /**
   * `SELECT ... FOR UPDATE`. The lock is held until the caller's transaction
   * commits, which is what serialises two administrators closing at once.
   */
  async lockById(tx: Tx, companyId: string, id: string): Promise<FiscalPeriod | null> {
    const rows = await asDb(tx)
      .select()
      .from(fiscalPeriods)
      .where(and(eq(fiscalPeriods.companyId, companyId), eq(fiscalPeriods.id, id)))
      .for('update');
    const row = rows[0];
    return row ? toPeriod(row) : null;
  }

  async setStatus(
    tx: Tx,
    period: FiscalPeriod,
    expected: FiscalPeriodSummary['status'],
  ): Promise<boolean> {
    const props = period.snapshot;
    const [result] = await asDb(tx)
      .update(fiscalPeriods)
      .set({ status: props.status })
      .where(
        and(
          eq(fiscalPeriods.id, props.id),
          eq(fiscalPeriods.companyId, props.companyId),
          eq(fiscalPeriods.status, expected),
        ),
      );
    return result.affectedRows > 0;
  }
}

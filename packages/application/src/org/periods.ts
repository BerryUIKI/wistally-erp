import type {
  ClosePeriodRequest,
  ClosePeriodResponse,
  FiscalPeriodView,
} from '@wistally/contracts';
import type {
  AccountMappingRepository,
  AccountRepository,
  AccountTotals,
  AuditLogRepository,
  CompanyRepository,
  DocumentSequenceRepository,
  FiscalPeriod,
  JournalEntryRepository,
  LedgerRepository,
  PeriodRepository,
} from '@wistally/domain';
import {
  JournalEntry as JournalEntryModel,
  buildProfitAndLossClose,
  buildYearEndClose,
  firstOpenEarlierPeriod,
  naturalBalance,
} from '@wistally/domain';
import type { Clock, IdGenerator, Money, Result, Tx, UnitOfWork } from '@wistally/kernel';
import { Money as MoneyValue, businessDate, failWith, ok } from '@wistally/kernel';

import { ledgerEntriesFor, periodKeyOf } from '../accounting/journals.js';

/** The two mappings a close needs; both point at equity accounts. */
const PROFIT_KEY = 'equity.currentProfit' as const;
const RETAINED_KEY = 'equity.retained' as const;

/** Revenue less expenses over a set of totals, in the profit's natural direction. */
function netProfitOfRows(totals: readonly AccountTotals[], currency: string): Money {
  let profit = MoneyValue.zero(currency);
  for (const row of totals) {
    if (row.type !== 'revenue' && row.type !== 'expense') {
      continue;
    }
    const amount = naturalBalance(row);
    profit = row.type === 'revenue' ? profit.add(amount) : profit.sub(amount);
  }
  return profit;
}

export class ListFiscalPeriodsUseCase {
  constructor(
    private readonly uow: UnitOfWork,
    private readonly periods: PeriodRepository,
    private readonly companies: CompanyRepository,
    private readonly clock: Clock,
  ) {}

  async execute(companyId: string): Promise<FiscalPeriodView[]> {
    const today = this.clock.now();
    return this.uow.transaction(async (tx) => {
      const company = await this.companies.findById(tx, companyId);
      const businessToday = businessDate(today, company?.timezone ?? 'Asia/Shanghai');
      const periods = await this.periods.list(tx, companyId);
      const ordered = periods.map((period) => ({
        id: period.snapshot.id,
        startDate: period.snapshot.startDate,
        status: period.snapshot.status,
      }));

      return periods.map((period) => {
        const props = period.snapshot;
        const blocked = firstOpenEarlierPeriod(ordered, {
          id: props.id,
          startDate: props.startDate,
        });
        return {
          id: props.id,
          fiscalYear: props.fiscalYear,
          periodNo: props.periodNo,
          startDate: props.startDate,
          endDate: props.endDate,
          status: props.status,
          isCurrent: props.startDate <= businessToday && businessToday <= props.endDate,
          closeBlockedBy: blocked ? blocked.startDate.slice(0, 7) : null,
        };
      });
    });
  }
}

export interface CloseFiscalPeriodInput extends ClosePeriodRequest {
  readonly companyId: string;
  readonly periodId: string;
  readonly actorId: string;
  readonly ip: string | null;
}

interface CloseAmounts {
  readonly currency: string;
  /** The period's own revenue and expense movement. */
  readonly periodTotals: readonly AccountTotals[];
  /** The current-year profit account's balance as of the period end. */
  readonly profitBalance: Money;
  readonly profitAccount: { readonly id: string; readonly name: string };
  readonly retainedAccount: { readonly id: string; readonly name: string };
}

interface WrittenEntry {
  readonly id: string;
  readonly docNo: string | null;
  readonly entryDate: string;
  readonly memo: string;
  readonly totalDebit: string;
}

/**
 * Closes a period: rolls its profit and loss into the current-year profit
 * account, and when it is the last period of the fiscal year also moves that
 * balance into retained earnings.
 *
 * §5.5 of the business model calls close a long-running operation, so it runs
 * in two halves. The amounts are read outside any lock; then a short
 * transaction takes the period row lock, re-reads the amounts, writes at most
 * two entries with their ledger rows, flips the status and records the audit.
 * The re-read matters: the figures that land in the entries must be the ones
 * the lock protects, not the ones a preview saw a moment earlier.
 */
export class CloseFiscalPeriodUseCase {
  constructor(
    private readonly uow: UnitOfWork,
    private readonly periods: PeriodRepository,
    private readonly accounts: AccountRepository,
    private readonly mappings: AccountMappingRepository,
    private readonly journals: JournalEntryRepository,
    private readonly ledger: LedgerRepository,
    private readonly sequences: DocumentSequenceRepository,
    private readonly audit: AuditLogRepository,
    private readonly companies: CompanyRepository,
    private readonly clock: Clock,
    private readonly ids: IdGenerator,
  ) {}

  async execute(input: CloseFiscalPeriodInput): Promise<Result<ClosePeriodResponse>> {
    const now = this.clock.now();

    // Phase 1 — fail fast, no lock held. Anything wrong that does not depend
    // on the ledger is reported here rather than after the entries are built.
    const prepared = await this.prepare(input);
    if (!prepared.ok) {
      return prepared;
    }

    // Phase 2 — the short transaction.
    return this.uow.transaction(async (tx) => {
      const locked = await this.periods.lockById(tx, input.companyId, input.periodId);
      if (!locked) {
        return failWith<ClosePeriodResponse>('ORG.PERIOD_NOT_FOUND', 'Fiscal period not found', {
          id: input.periodId,
        });
      }
      if (locked.snapshot.status !== 'open') {
        return failWith<ClosePeriodResponse>(
          'ORG.PERIOD_ALREADY_CLOSED',
          'This period is already closed',
          { period: locked.label },
        );
      }

      const blocked = await this.blockingPeriod(tx, input.companyId, locked);
      if (blocked) {
        return failWith<ClosePeriodResponse>(
          'ORG.PERIOD_OUT_OF_ORDER',
          'Close the earlier periods first',
          { blockedBy: blocked },
        );
      }

      const amounts = await this.loadAmounts(tx, input.companyId, locked, prepared.value.currency);
      if (!amounts.ok) {
        return amounts;
      }

      const entries: WrittenEntry[] = [];
      const currency = amounts.value.currency;
      const periodKey = periodKeyOf(locked.snapshot.endDate);

      // ① Profit and loss → current-year profit.
      const rollOver = buildProfitAndLossClose(
        amounts.value.periodTotals,
        currency,
        amounts.value.profitAccount.id,
        amounts.value.profitAccount.name,
      );
      const profitClosed = netProfitOfRows(amounts.value.periodTotals, currency);

      if (rollOver.length > 0) {
        const written = await this.writeEntry(tx, {
          companyId: input.companyId,
          period: locked,
          periodKey,
          entryDate: locked.snapshot.endDate,
          memo: `Close ${locked.label}: profit and loss roll-over`,
          lines: rollOver,
          sourceEvent: 'closed',
          actorId: input.actorId,
          now,
        });
        if (!written.ok) {
          return written;
        }
        entries.push(written.value);
      }

      // ② Year end: whatever ① left in the profit account moves to retained
      // earnings, so the next year starts from a clean profit account.
      let yearClosed = false;
      if (await this.isLastPeriodOfYear(tx, input.companyId, locked)) {
        const yearLines = buildYearEndClose(
          amounts.value.profitBalance.add(profitClosed),
          amounts.value.profitAccount.id,
          amounts.value.retainedAccount.id,
          locked.snapshot.fiscalYear,
        );
        if (yearLines.length > 0) {
          const written = await this.writeEntry(tx, {
            companyId: input.companyId,
            period: locked,
            periodKey,
            entryDate: locked.snapshot.endDate,
            memo: `Year end ${locked.snapshot.fiscalYear}: profit to retained earnings`,
            lines: yearLines,
            sourceEvent: 'year_end',
            actorId: input.actorId,
            now,
          });
          if (!written.ok) {
            return written;
          }
          entries.push(written.value);
          yearClosed = true;
        }
      }

      const closed = locked.close();
      if (!closed.ok) {
        return closed;
      }
      const applied = await this.periods.setStatus(tx, closed.value, 'open');
      if (!applied) {
        return failWith<ClosePeriodResponse>(
          'COMMON.VERSION_CONFLICT',
          'This period was changed by somebody else; reload and try again',
        );
      }

      await this.audit.append(tx, {
        id: this.ids.next(),
        companyId: input.companyId,
        actorId: input.actorId,
        action: 'org.period.closed',
        entityType: 'fiscal_period',
        entityId: locked.snapshot.id,
        before: { status: 'open', period: locked.label },
        after: {
          status: 'closed',
          period: locked.label,
          profitClosed: profitClosed.toStorageString(),
          yearClosed,
          entries: entries.map((entry) => entry.docNo),
        },
        ip: input.ip,
        createdAt: now,
      });

      return ok({
        period: {
          id: locked.snapshot.id,
          fiscalYear: locked.snapshot.fiscalYear,
          periodNo: locked.snapshot.periodNo,
          startDate: locked.snapshot.startDate,
          endDate: locked.snapshot.endDate,
          status: 'closed' as const,
          isCurrent: false,
          closeBlockedBy: null,
        },
        entries,
        profitClosed: profitClosed.toStorageString(),
        yearClosed,
      });
    });
  }

  /** Existence, openness and ordering, all outside the lock. */
  private async prepare(
    input: CloseFiscalPeriodInput,
  ): Promise<Result<{ readonly currency: string }>> {
    return this.uow.transaction(async (tx) => {
      const period = await this.periods.findById(tx, input.companyId, input.periodId);
      if (!period) {
        return failWith<{ readonly currency: string }>(
          'ORG.PERIOD_NOT_FOUND',
          'Fiscal period not found',
          { id: input.periodId },
        );
      }
      if (period.snapshot.status !== 'open') {
        return failWith<{ readonly currency: string }>(
          'ORG.PERIOD_ALREADY_CLOSED',
          'This period is already closed',
          { period: period.label },
        );
      }
      const blocked = await this.blockingPeriod(tx, input.companyId, period);
      if (blocked) {
        return failWith<{ readonly currency: string }>(
          'ORG.PERIOD_OUT_OF_ORDER',
          'Close the earlier periods first',
          { blockedBy: blocked },
        );
      }
      const company = await this.companies.findById(tx, input.companyId);
      return ok({ currency: company?.baseCurrency ?? 'CNY' });
    });
  }

  private async blockingPeriod(
    tx: Tx,
    companyId: string,
    period: FiscalPeriod,
  ): Promise<string | null> {
    const all = await this.periods.list(tx, companyId);
    const blocked = firstOpenEarlierPeriod(
      all.map((entry) => ({
        id: entry.snapshot.id,
        startDate: entry.snapshot.startDate,
        status: entry.snapshot.status,
      })),
      { id: period.snapshot.id, startDate: period.snapshot.startDate },
    );
    return blocked ? blocked.startDate.slice(0, 7) : null;
  }

  private async loadAmounts(
    tx: Tx,
    companyId: string,
    period: FiscalPeriod,
    currency: string,
  ): Promise<Result<CloseAmounts>> {
    const profitMapping = await this.mappings.findByKey(tx, companyId, PROFIT_KEY);
    if (!profitMapping) {
      return failWith<CloseAmounts>(
        'ACCOUNTING.MAPPING_MISSING',
        'Account mapping is not configured',
        { key: PROFIT_KEY },
      );
    }
    const retainedMapping = await this.mappings.findByKey(tx, companyId, RETAINED_KEY);
    if (!retainedMapping) {
      return failWith<CloseAmounts>(
        'ACCOUNTING.MAPPING_MISSING',
        'Account mapping is not configured',
        { key: RETAINED_KEY },
      );
    }

    const [profitAccount, retainedAccount] = await Promise.all([
      this.accounts.findById(tx, companyId, profitMapping.snapshot.accountId),
      this.accounts.findById(tx, companyId, retainedMapping.snapshot.accountId),
    ]);
    if (!profitAccount || !retainedAccount) {
      return failWith<CloseAmounts>(
        'ACCOUNTING.ACCOUNT_NOT_FOUND',
        'A mapped closing account no longer exists',
      );
    }

    const [periodRows, cumulative, chart] = await Promise.all([
      this.ledger.totalsByAccount(tx, companyId, {
        from: period.snapshot.startDate,
        to: period.snapshot.endDate,
      }),
      this.ledger.totalsByAccount(tx, companyId, { from: null, to: period.snapshot.endDate }),
      this.accounts.list(tx, companyId),
    ]);

    const byId = new Map(chart.map((account) => [account.snapshot.id, account.snapshot]));
    const toTotals = (
      rows: readonly { accountId: string; debitTotal: string; creditTotal: string }[],
    ): AccountTotals[] =>
      rows
        .flatMap((row) => {
          const account = byId.get(row.accountId);
          if (!account) {
            return [];
          }
          return [
            {
              accountId: account.id,
              code: account.code,
              name: account.name,
              type: account.type,
              debitTotal: MoneyValue.fromString(row.debitTotal, currency),
              creditTotal: MoneyValue.fromString(row.creditTotal, currency),
            },
          ];
        })
        .sort((left, right) => left.code.localeCompare(right.code));

    const profitRow = cumulative.find((row) => row.accountId === profitAccount.snapshot.id);
    const profitBalance = profitRow
      ? MoneyValue.fromString(profitRow.creditTotal, currency).sub(
          MoneyValue.fromString(profitRow.debitTotal, currency),
        )
      : MoneyValue.zero(currency);

    return ok({
      currency,
      periodTotals: toTotals(periodRows),
      profitBalance,
      profitAccount: { id: profitAccount.snapshot.id, name: profitAccount.snapshot.name },
      retainedAccount: { id: retainedAccount.snapshot.id, name: retainedAccount.snapshot.name },
    });
  }

  private async isLastPeriodOfYear(
    tx: Tx,
    companyId: string,
    period: FiscalPeriod,
  ): Promise<boolean> {
    const all = await this.periods.list(tx, companyId);
    return !all.some(
      (entry) =>
        entry.snapshot.fiscalYear === period.snapshot.fiscalYear &&
        entry.snapshot.startDate > period.snapshot.startDate,
    );
  }

  /** Writes one closing entry together with its ledger rows. */
  private async writeEntry(
    tx: Tx,
    input: {
      readonly companyId: string;
      readonly period: FiscalPeriod;
      readonly periodKey: string;
      readonly entryDate: string;
      readonly memo: string;
      readonly lines: readonly {
        readonly accountId: string;
        readonly side: 'debit' | 'credit';
        readonly amount: Money;
        readonly memo: string;
      }[];
      readonly sourceEvent: 'closed' | 'year_end';
      readonly actorId: string;
      readonly now: Date;
    },
  ): Promise<Result<WrittenEntry>> {
    const docNo = await this.sequences.allocate(tx, {
      companyId: input.companyId,
      docType: 'journal',
      periodKey: input.periodKey,
      prefix: 'JE',
      padding: 4,
    });

    const created = JournalEntryModel.createPosted({
      id: this.ids.next(),
      companyId: input.companyId,
      docNo: docNo.docNo,
      entryDate: input.entryDate,
      memo: input.memo,
      lines: input.lines.map((line) => ({
        id: this.ids.next(),
        accountId: line.accountId,
        side: line.side,
        amount: line.amount,
        memo: line.memo,
      })),
      sourceType: 'period_close',
      sourceId: input.period.snapshot.id,
      sourceEvent: input.sourceEvent,
      actorId: input.actorId,
      now: input.now,
    });
    if (!created.ok) {
      return created;
    }

    await this.journals.insert(tx, created.value);
    await this.ledger.append(
      tx,
      ledgerEntriesFor(created.value, input.period.snapshot.id, input.actorId, input.now, this.ids),
    );

    const currency = created.value.snapshot.lines[0]?.amount.currency ?? 'CNY';
    let totalDebit = MoneyValue.zero(currency);
    for (const line of created.value.snapshot.lines) {
      if (line.side === 'debit') {
        totalDebit = totalDebit.add(line.amount);
      }
    }

    return ok({
      id: created.value.snapshot.id,
      docNo: created.value.snapshot.docNo,
      entryDate: created.value.snapshot.entryDate,
      memo: created.value.snapshot.memo,
      totalDebit: totalDebit.toStorageString(),
    });
  }
}

import type {
  BalanceSheetLineView,
  BalanceSheetView,
  GeneralLedgerQuery,
  GeneralLedgerView,
  IncomeStatementView,
  ReportRangeQuery,
  TrialBalanceQuery,
  TrialBalanceView,
} from '@wistally/contracts';
import type {
  Account,
  AccountRepository,
  AccountTotals,
  CompanyRepository,
  LedgerRange,
  LedgerRepository,
} from '@wistally/domain';
import { naturalBalance, netProfitOf, signedBalance, sumAmounts } from '@wistally/domain';
import type { Money, Result, Tx, UnitOfWork } from '@wistally/kernel';
import { Money as MoneyValue, failWith, ok } from '@wistally/kernel';

/** The unclosed-profit line has no account behind it. */
const UNCLOSED_PROFIT_CODE = '—';

interface ReportContext {
  readonly currency: string;
  /** Every live account with movement in the range, in code order. */
  readonly totals: readonly AccountTotals[];
}

export interface ReportDeps {
  readonly accounts: AccountRepository;
  readonly ledger: LedgerRepository;
  readonly companies: CompanyRepository;
}

/**
 * Joins the chart to the ledger's per-account totals.
 *
 * The chart supplies the name, type and order; the ledger supplies the
 * figures. Accounts with no movement in the range simply drop out, which is
 * what every report wants: a report lists the accounts that have something to
 * say about the period.
 */
export async function loadReportContext(
  tx: Tx,
  companyId: string,
  range: LedgerRange,
  accounts: AccountRepository,
  ledger: LedgerRepository,
  companies: CompanyRepository,
): Promise<ReportContext> {
  const company = await companies.findById(tx, companyId);
  const currency = company?.baseCurrency ?? 'CNY';
  const [chart, movements] = await Promise.all([
    accounts.list(tx, companyId),
    ledger.totalsByAccount(tx, companyId, range),
  ]);
  return { currency, totals: joinTotals(chart, movements, currency) };
}

function joinTotals(
  chart: readonly Account[],
  movements: readonly { accountId: string; debitTotal: string; creditTotal: string }[],
  currency: string,
): AccountTotals[] {
  const byId = new Map(movements.map((row) => [row.accountId, row]));
  const totals: AccountTotals[] = [];
  for (const account of chart) {
    const props = account.snapshot;
    const movement = byId.get(props.id);
    if (!movement) {
      continue;
    }
    totals.push({
      accountId: props.id,
      code: props.code,
      name: props.name,
      type: props.type,
      debitTotal: MoneyValue.fromString(movement.debitTotal, currency),
      creditTotal: MoneyValue.fromString(movement.creditTotal, currency),
    });
  }
  return totals;
}

function section(
  rows: readonly AccountTotals[],
  currency: string,
): { rows: BalanceSheetLineView[]; total: Money } {
  const lines = rows.map((row) => ({
    accountId: row.accountId,
    code: row.code,
    name: row.name,
    amount: naturalBalance(row),
  }));
  return {
    rows: lines.map((line) => ({ ...line, amount: line.amount.toStorageString() })),
    total: sumAmounts(
      lines.map((line) => line.amount),
      currency,
    ),
  };
}

export class GetTrialBalanceUseCase {
  constructor(
    private readonly uow: UnitOfWork,
    private readonly accounts: AccountRepository,
    private readonly ledger: LedgerRepository,
    private readonly companies: CompanyRepository,
  ) {}

  async execute(companyId: string, query: TrialBalanceQuery): Promise<TrialBalanceView> {
    return this.uow.transaction(async (tx) => {
      const { currency, totals } = await loadReportContext(
        tx,
        companyId,
        { from: query.from, to: query.to },
        this.accounts,
        this.ledger,
        this.companies,
      );

      const rows = totals.map((row) => ({
        accountId: row.accountId,
        accountCode: row.code,
        accountName: row.name,
        accountType: row.type,
        debitTotal: row.debitTotal.toStorageString(),
        creditTotal: row.creditTotal.toStorageString(),
        balance: signedBalance(row).toStorageString(),
      }));

      const totalDebit = sumAmounts(
        totals.map((row) => row.debitTotal),
        currency,
      );
      const totalCredit = sumAmounts(
        totals.map((row) => row.creditTotal),
        currency,
      );

      return {
        from: query.from,
        to: query.to,
        currency,
        rows,
        totalDebit: totalDebit.toStorageString(),
        totalCredit: totalCredit.toStorageString(),
        difference: totalDebit.sub(totalCredit).toStorageString(),
      };
    });
  }
}

export class GetGeneralLedgerUseCase {
  constructor(
    private readonly uow: UnitOfWork,
    private readonly accounts: AccountRepository,
    private readonly ledger: LedgerRepository,
    private readonly companies: CompanyRepository,
  ) {}

  async execute(companyId: string, query: GeneralLedgerQuery): Promise<Result<GeneralLedgerView>> {
    return this.uow.transaction(async (tx) => {
      const account = await this.accounts.findById(tx, companyId, query.accountId);
      if (!account) {
        return failWith<GeneralLedgerView>('ACCOUNTING.ACCOUNT_NOT_FOUND', 'Account not found', {
          id: query.accountId,
        });
      }
      const company = await this.companies.findById(tx, companyId);
      const currency = company?.baseCurrency ?? 'CNY';

      const [opening, lines] = await Promise.all([
        this.ledger.balanceBefore(tx, companyId, query.accountId, query.from),
        this.ledger.linesForAccount(tx, companyId, query.accountId, {
          from: query.from,
          to: query.to,
          limit: query.limit,
        }),
      ]);

      let movement = MoneyValue.zero(currency);
      const rows = lines.map((line) => {
        const debit = MoneyValue.fromString(line.debit, currency);
        const credit = MoneyValue.fromString(line.credit, currency);
        movement = movement.add(debit).sub(credit);
        return {
          journalEntryId: line.journalEntryId,
          docNo: line.docNo,
          entryDate: line.entryDate,
          memo: line.memo,
          lineNo: line.lineNo,
          debit: debit.toStorageString(),
          credit: credit.toStorageString(),
          runningBalance: MoneyValue.fromString(line.runningBalance, currency).toStorageString(),
        };
      });

      const props = account.snapshot;
      const openingBalance = MoneyValue.fromString(opening, currency);
      return ok({
        accountId: props.id,
        accountCode: props.code,
        accountName: props.name,
        accountType: props.type,
        from: query.from,
        to: query.to,
        currency,
        openingBalance: openingBalance.toStorageString(),
        rows,
        closingBalance: openingBalance.add(movement).toStorageString(),
      });
    });
  }
}

/**
 * The balance sheet at a point in time, reusable inside another transaction.
 *
 * The reconciliation check reads the same numbers; sharing this function keeps
 * the report and the check from drifting apart.
 */
export async function balanceSheetAt(
  tx: Tx,
  companyId: string,
  asOf: string,
  deps: ReportDeps,
): Promise<BalanceSheetView> {
  // Everything ever posted up to the as-of date: the balance sheet is a
  // point-in-time statement, not a movement report.
  const { currency, totals } = await loadReportContext(
    tx,
    companyId,
    { from: null, to: asOf },
    deps.accounts,
    deps.ledger,
    deps.companies,
  );

  const assets = section(
    totals.filter((row) => row.type === 'asset'),
    currency,
  );
  const liabilities = section(
    totals.filter((row) => row.type === 'liability'),
    currency,
  );
  const equity = section(
    totals.filter((row) => row.type === 'equity'),
    currency,
  );

  // Profit and loss not yet rolled into "Current year profit" by a period
  // close. Once closing entries exist they zero these accounts, so this
  // line shrinks to whatever the last close left open — and never
  // double-counts what is already sitting in the equity accounts.
  const unclosedProfit = netProfitOf(totals, currency);
  const equityRows = [...equity.rows];
  if (!unclosedProfit.isZero()) {
    equityRows.push({
      accountId: null,
      code: UNCLOSED_PROFIT_CODE,
      name: 'Profit and loss not yet closed',
      amount: unclosedProfit.toStorageString(),
    });
  }
  const equityTotal = equity.total.add(unclosedProfit);
  const liabilitiesAndEquity = liabilities.total.add(equityTotal);

  return {
    asOf,
    currency,
    assets: { rows: assets.rows, total: assets.total.toStorageString() },
    liabilities: { rows: liabilities.rows, total: liabilities.total.toStorageString() },
    equity: { rows: equityRows, total: equityTotal.toStorageString() },
    unclosedProfit: unclosedProfit.toStorageString(),
    totalLiabilitiesAndEquity: liabilitiesAndEquity.toStorageString(),
    difference: assets.total.sub(liabilitiesAndEquity).toStorageString(),
  };
}

export class GetBalanceSheetUseCase {
  constructor(
    private readonly uow: UnitOfWork,
    private readonly accounts: AccountRepository,
    private readonly ledger: LedgerRepository,
    private readonly companies: CompanyRepository,
  ) {}

  async execute(companyId: string, asOf: string): Promise<BalanceSheetView> {
    return this.uow.transaction((tx) =>
      balanceSheetAt(tx, companyId, asOf, {
        accounts: this.accounts,
        ledger: this.ledger,
        companies: this.companies,
      }),
    );
  }
}

export class GetIncomeStatementUseCase {
  constructor(
    private readonly uow: UnitOfWork,
    private readonly accounts: AccountRepository,
    private readonly ledger: LedgerRepository,
    private readonly companies: CompanyRepository,
  ) {}

  async execute(companyId: string, query: ReportRangeQuery): Promise<IncomeStatementView> {
    return this.uow.transaction(async (tx) => {
      const { currency, totals } = await loadReportContext(
        tx,
        companyId,
        { from: query.from, to: query.to },
        this.accounts,
        this.ledger,
        this.companies,
      );

      const revenue = section(
        totals.filter((row) => row.type === 'revenue'),
        currency,
      );
      const expenses = section(
        totals.filter((row) => row.type === 'expense'),
        currency,
      );

      return {
        from: query.from,
        to: query.to,
        currency,
        revenue: { rows: revenue.rows, total: revenue.total.toStorageString() },
        expenses: { rows: expenses.rows, total: expenses.total.toStorageString() },
        netProfit: revenue.total.sub(expenses.total).toStorageString(),
      };
    });
  }
}

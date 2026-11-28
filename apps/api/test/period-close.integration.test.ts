import type { RowDataPacket } from 'mysql2/promise';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import {
  CloseFiscalPeriodUseCase,
  GetBalanceSheetUseCase,
  GetIncomeStatementUseCase,
  GetTrialBalanceUseCase,
  ListFiscalPeriodsUseCase,
  MappingAccountResolver,
  PostingService,
} from '@wistally/application';
import {
  type DatabaseHandle,
  DrizzleAccountMappingRepository,
  DrizzleAccountRepository,
  DrizzleAuditLogRepository,
  DrizzleCompanyRepository,
  DrizzleDocumentSequenceRepository,
  DrizzleJournalEntryRepository,
  DrizzleLedgerRepository,
  DrizzlePeriodRepository,
  DrizzleUnitOfWork,
  createDatabase,
} from '@wistally/db';
import { FixedClock, Money, UuidV7Generator, uuidv7 } from '@wistally/kernel';

const DATABASE_URL = process.env.DATABASE_URL;
const describeIfDatabase = DATABASE_URL ? describe : describe.skip;

/**
 * A month of the seeded year that no other test file touches, so the goldens
 * below are computed from this test's postings alone.
 */
const ENTRY_DATE = '2026-08-15';
const PERIOD_START = '2026-08-01';
const PERIOD_END = '2026-08-31';

describeIfDatabase('period close', () => {
  let handle: DatabaseHandle;
  let unitOfWork: DrizzleUnitOfWork;
  let posting: PostingService;
  let periods: DrizzlePeriodRepository;
  let closePeriod: CloseFiscalPeriodUseCase;
  let listPeriods: ListFiscalPeriodsUseCase;
  let trialBalance: GetTrialBalanceUseCase;
  let balanceSheet: GetBalanceSheetUseCase;
  let incomeStatement: GetIncomeStatementUseCase;
  let companyId: string;
  let actorId: string;
  let augustId: string;

  beforeAll(async () => {
    handle = createDatabase(DATABASE_URL as string, 6);
    unitOfWork = new DrizzleUnitOfWork(handle.db);
    const accounts = new DrizzleAccountRepository();
    const mappings = new DrizzleAccountMappingRepository();
    const journals = new DrizzleJournalEntryRepository();
    const ledger = new DrizzleLedgerRepository();
    periods = new DrizzlePeriodRepository();
    const companies = new DrizzleCompanyRepository();
    const sequences = new DrizzleDocumentSequenceRepository();
    const audit = new DrizzleAuditLogRepository();
    const clock = new FixedClock(new Date(`${ENTRY_DATE}T02:00:00.000Z`));
    const ids = new UuidV7Generator();
    actorId = uuidv7();

    posting = new PostingService(
      journals,
      ledger,
      sequences,
      new MappingAccountResolver(mappings),
      accounts,
      periods,
      audit,
      clock,
      ids,
    );
    trialBalance = new GetTrialBalanceUseCase(unitOfWork, accounts, ledger, companies);
    balanceSheet = new GetBalanceSheetUseCase(unitOfWork, accounts, ledger, companies);
    incomeStatement = new GetIncomeStatementUseCase(unitOfWork, accounts, ledger, companies);
    listPeriods = new ListFiscalPeriodsUseCase(unitOfWork, periods, companies, clock);
    closePeriod = new CloseFiscalPeriodUseCase(
      unitOfWork,
      periods,
      accounts,
      mappings,
      journals,
      ledger,
      sequences,
      audit,
      companies,
      clock,
      ids,
    );

    const [rows] = await handle.pool.query<RowDataPacket[]>(
      'select id from companies order by created_at asc limit 1',
    );
    companyId = (rows[0]?.id as string | undefined) ?? '';

    const [august] = await handle.pool.query<RowDataPacket[]>(
      'select id from fiscal_periods where company_id = ? and start_date = ?',
      [companyId, PERIOD_START],
    );
    augustId = (august[0]?.id as string | undefined) ?? '';

    await resetPeriod();
  });

  afterAll(async () => {
    await resetPeriod();
    await handle.pool.end();
  });

  /**
   * Clears everything from August to the end of the year and reopens those
   * periods, so a failed run leaves nothing for the next one to trip over.
   */
  async function resetPeriod(): Promise<void> {
    if (!companyId) return;
    const window = [PERIOD_START, '2026-12-31'];
    await handle.pool.query('delete from ledger_entries where entry_date between ? and ?', window);
    await handle.pool.query(
      'delete from journal_entries where entry_date between ? and ? and reversal_of_id is not null',
      window,
    );
    await handle.pool.query('delete from journal_entries where entry_date between ? and ?', window);
    // Jan-Jul are reopened so the ordering test starts from a known state; the
    // test that needs them closed closes them itself.
    await handle.pool.query(
      "update fiscal_periods set status = 'open' where company_id = ? and start_date >= ?",
      [companyId, '2026-01-01'],
    );
  }

  /** Closes every open period before `startDate`, oldest first. */
  async function closeUpTo(startDate: string): Promise<void> {
    const [rows] = await handle.pool.query<RowDataPacket[]>(
      "select id from fiscal_periods where company_id = ? and start_date < ? and status = 'open' order by start_date",
      [companyId, startDate],
    );
    for (const row of rows) {
      await closePeriod.execute({
        companyId,
        periodId: row.id as string,
        version: 1,
        actorId,
        ip: null,
      });
    }
  }

  function money(value: string): Money {
    return Money.fromString(value, 'CNY');
  }

  async function post(
    sourceType: string,
    memo: string,
    event: Parameters<PostingService['post']>[1]['event'],
    entryDate: string = ENTRY_DATE,
  ) {
    const result = await unitOfWork.transaction((tx) =>
      posting.post(tx, {
        companyId,
        entryDate,
        memo,
        sourceType,
        sourceId: uuidv7(),
        sourceEvent: 'posted',
        event,
        actorId,
        ip: null,
      }),
    );
    if (!result.ok) {
      throw new Error(`expected the event to post: ${result.error.code}`);
    }
  }

  async function postOneSale(): Promise<void> {
    await post('it_close_shipment', 'Ship 10 units', {
      type: 'salesShipment',
      cost: money('600'),
    });
    await post('it_close_invoice', 'Invoice 10 units', {
      type: 'salesInvoice',
      net: money('1000'),
      tax: money('130'),
    });
  }

  async function close(periodId: string) {
    const result = await closePeriod.execute({
      companyId,
      periodId,
      version: 1,
      actorId,
      ip: null,
    });
    if (!result.ok) {
      throw new Error(`expected the close to succeed: ${result.error.code}`);
    }
    return result.value;
  }

  async function periodStatus(periodId: string): Promise<string> {
    const [rows] = await handle.pool.query<RowDataPacket[]>(
      'select status from fiscal_periods where id = ?',
      [periodId],
    );
    return (rows[0]?.status as string | undefined) ?? '';
  }

  it('lists the seeded year in order and flags the blockers', async () => {
    if (!companyId) return;

    const list = await listPeriods.execute(companyId);
    expect(list).toHaveLength(12);
    expect(list[0]?.startDate).toBe('2026-01-01');
    expect(list[11]?.startDate).toBe('2026-12-01');
    // January is open, so nothing after it may be closed yet.
    expect(list[0]?.closeBlockedBy).toBeNull();
    expect(list[1]?.closeBlockedBy).toBe('2026-01');
  });

  it('refuses to close a later period while an earlier one is open', async () => {
    if (!companyId) return;

    const result = await closePeriod.execute({
      companyId,
      periodId: augustId,
      version: 1,
      actorId,
      ip: null,
    });
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.error.code).toBe('ORG.PERIOD_OUT_OF_ORDER');
    }
    expect(await periodStatus(augustId)).toBe('open');
  });

  it('closes the period, zeroes profit and loss, and still balances', async () => {
    if (!companyId) return;

    await postOneSale();
    // The ordering guard is real, so close January through July first. Only
    // August carries any postings.
    await closeUpTo(PERIOD_START);

    const before = await balanceSheet.execute(companyId, PERIOD_END);
    // Before the close, the whole result sits on the derived unclosed line.
    expect(before.unclosedProfit).toBe('400.000000');

    const closed = await close(augustId);

    expect(closed.entries).toHaveLength(1);
    expect(closed.profitClosed).toBe('400.000000');
    // 2026-08 is not the last period of the year, so no year-end entry.
    expect(closed.yearClosed).toBe(false);
    expect(await periodStatus(augustId)).toBe('closed');

    const income = await incomeStatement.execute(companyId, {
      from: PERIOD_START,
      to: PERIOD_END,
    });
    // The close nets every profit and loss account to nothing.
    expect(income.revenue.total).toBe('0.000000');
    expect(income.expenses.total).toBe('0.000000');
    expect(income.netProfit).toBe('0.000000');

    const trial = await trialBalance.execute(companyId, { from: PERIOD_START, to: PERIOD_END });
    expect(trial.difference).toBe('0.000000');
    const byCode = new Map(trial.rows.map((row) => [row.accountCode, row]));
    expect(byCode.get('3103')?.balance).toBe('-400.000000');

    const after = await balanceSheet.execute(companyId, PERIOD_END);
    expect(after.unclosedProfit).toBe('0.000000');
    expect(after.difference).toBe('0.000000');
    // The result moved from the derived line into the real profit account.
    expect(after.equity.rows.find((row) => row.code === '3103')?.amount).toBe('400.000000');
  });

  it('refuses to close the same period twice', async () => {
    if (!companyId) return;

    const result = await closePeriod.execute({
      companyId,
      periodId: augustId,
      version: 1,
      actorId,
      ip: null,
    });
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.error.code).toBe('ORG.PERIOD_ALREADY_CLOSED');
    }
  });

  it('refuses to post into the closed period', async () => {
    if (!companyId) return;

    const result = await unitOfWork.transaction((tx) =>
      posting.post(tx, {
        companyId,
        entryDate: ENTRY_DATE,
        memo: 'Too late',
        sourceType: 'it_close_late',
        sourceId: uuidv7(),
        sourceEvent: 'posted',
        event: { type: 'receipt', amount: money('10') },
        actorId,
        ip: null,
      }),
    );
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.error.code).toBe('ACCOUNTING.PERIOD_CLOSED');
    }
  });

  it('closes December and moves the year result into retained earnings', async () => {
    if (!companyId) return;

    // September through November are empty; closing them keeps the ordering
    // guard happy so December can go. December itself carries a small cost.
    const decemberStart = '2026-12-01';
    await post(
      'it_close_dec_shipment',
      'December shipment',
      { type: 'salesShipment', cost: money('100') },
      '2026-12-15',
    );

    for (const start of ['2026-09-01', '2026-10-01', '2026-11-01']) {
      const [row] = await handle.pool.query<RowDataPacket[]>(
        'select id from fiscal_periods where company_id = ? and start_date = ?',
        [companyId, start],
      );
      const id = row[0]?.id as string | undefined;
      if (!id) {
        throw new Error(`expected a period starting ${start}`);
      }
      await close(id);
    }

    const [december] = await handle.pool.query<RowDataPacket[]>(
      'select id from fiscal_periods where company_id = ? and start_date = ?',
      [companyId, decemberStart],
    );
    const decemberId = december[0]?.id as string | undefined;
    if (!decemberId) {
      throw new Error('expected a December period');
    }

    const closed = await close(decemberId);
    expect(closed.yearClosed).toBe(true);
    expect(closed.entries).toHaveLength(2);

    const [balances] = await handle.pool.query<RowDataPacket[]>(
      `select a.code, sum(le.debit_amount - le.credit_amount) as balance
         from ledger_entries le
         join accounts a on a.id = le.account_id
        where le.company_id = ? and a.code in ('3103','3104')
        group by a.code`,
      [companyId],
    );
    const byCode = new Map(balances.map((row) => [row.code as string, String(row.balance)]));
    // 3103 empties into 3104, which now carries everything the year earned:
    // August's 400 profit less December's 100 cost of goods sold.
    expect(byCode.get('3103')).toBe('0.000000');
    expect(byCode.get('3104')).toBe('-300.000000');
  });
});

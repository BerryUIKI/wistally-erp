import type { RowDataPacket } from 'mysql2/promise';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import {
  GetBalanceSheetUseCase,
  GetGeneralLedgerUseCase,
  GetIncomeStatementUseCase,
  GetTrialBalanceUseCase,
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
 * A date of this test's own, so nothing another test file posted can land in
 * the window the goldens are computed over. June is seeded, and the posting
 * service only needs an open period covering the date.
 */
const ENTRY_DATE = '2026-06-15';

describeIfDatabase('financial reports', () => {
  let handle: DatabaseHandle;
  let unitOfWork: DrizzleUnitOfWork;
  let journalIds: DrizzleJournalEntryRepository;
  let posting: PostingService;
  let trialBalance: GetTrialBalanceUseCase;
  let generalLedger: GetGeneralLedgerUseCase;
  let balanceSheet: GetBalanceSheetUseCase;
  let incomeStatement: GetIncomeStatementUseCase;
  let companyId: string;
  let actorId: string;
  let arAccountId: string;

  beforeAll(async () => {
    handle = createDatabase(DATABASE_URL as string, 6);
    unitOfWork = new DrizzleUnitOfWork(handle.db);
    const accounts = new DrizzleAccountRepository();
    const mappings = new DrizzleAccountMappingRepository();
    journalIds = new DrizzleJournalEntryRepository();
    const ledger = new DrizzleLedgerRepository();
    const periods = new DrizzlePeriodRepository();
    const companies = new DrizzleCompanyRepository();
    const sequences = new DrizzleDocumentSequenceRepository();
    const audit = new DrizzleAuditLogRepository();
    const clock = new FixedClock(new Date(`${ENTRY_DATE}T02:00:00.000Z`));
    const ids = new UuidV7Generator();
    actorId = uuidv7();

    posting = new PostingService(
      journalIds,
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
    generalLedger = new GetGeneralLedgerUseCase(unitOfWork, accounts, ledger, companies);
    balanceSheet = new GetBalanceSheetUseCase(unitOfWork, accounts, ledger, companies);
    incomeStatement = new GetIncomeStatementUseCase(unitOfWork, accounts, ledger, companies);

    const [rows] = await handle.pool.query<RowDataPacket[]>(
      'select id from companies order by created_at asc limit 1',
    );
    companyId = (rows[0]?.id as string | undefined) ?? '';

    const ar = await unitOfWork.transaction((tx) => accounts.findByCode(tx, companyId, '1122'));
    arAccountId = ar?.snapshot.id ?? '';

    // The goldens below are computed from this ledger alone, so nothing the
    // rest of the test suite posted may be in the window.
    await wipeWindow();
  });

  /**
   * Removes every posting on ENTRY_DATE. Reversals reference their original
   * through a self-referencing foreign key, so the mirrors go first.
   */
  async function wipeWindow(): Promise<void> {
    await handle.pool.query('delete from ledger_entries where entry_date = ?', [ENTRY_DATE]);
    await handle.pool.query(
      'delete from journal_entries where entry_date = ? and reversal_of_id is not null',
      [ENTRY_DATE],
    );
    await handle.pool.query('delete from journal_entries where entry_date = ?', [ENTRY_DATE]);
  }

  afterAll(async () => {
    if (actorId) {
      await wipeWindow();
    }
    await handle.pool.end();
  });

  function money(value: string): Money {
    return Money.fromString(value, 'CNY');
  }

  async function post(
    sourceType: string,
    sourceId: string,
    memo: string,
    event: Parameters<PostingService['post']>[1]['event'],
  ): Promise<void> {
    const result = await unitOfWork.transaction((tx) =>
      posting.post(tx, {
        companyId,
        entryDate: ENTRY_DATE,
        memo,
        sourceType,
        sourceId,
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
    if (!companyId) return;
    await post('it_sales_shipment', uuidv7(), 'Ship 10 units', {
      type: 'salesShipment',
      cost: money('600'),
    });
    await post('it_sales_invoice', uuidv7(), 'Invoice 10 units', {
      type: 'salesInvoice',
      net: money('1000'),
      tax: money('130'),
    });
    await post('it_receipt', uuidv7(), 'Receipt from customer', {
      type: 'receipt',
      amount: money('1130'),
    });
  }

  it('balances the trial balance and states the golden sale income', async () => {
    if (!companyId) return;
    await postOneSale();

    const report = await trialBalance.execute(companyId, { from: ENTRY_DATE, to: ENTRY_DATE });

    expect(report.difference).toBe('0.000000');
    expect(report.totalDebit).toBe(report.totalCredit);
    expect(report.currency).toBe('CNY');

    const byCode = new Map(report.rows.map((row) => [row.accountCode, row]));
    // docs/03 §10: COGS 600 against inventory, AR cleared by the receipt,
    // revenue 1,000 and output VAT 130.
    expect(byCode.get('5401')).toMatchObject({
      debitTotal: '600.000000',
      creditTotal: '0.000000',
      balance: '600.000000',
    });
    expect(byCode.get('1405')?.balance).toBe('-600.000000');
    expect(byCode.get('1122')?.balance).toBe('0.000000');
    expect(byCode.get('5001')?.balance).toBe('-1000.000000');
    expect(byCode.get('222102')?.balance).toBe('-130.000000');
    expect(byCode.get('1002')?.balance).toBe('1130.000000');
  });

  it('states the golden sale income statement', async () => {
    if (!companyId) return;

    const report = await incomeStatement.execute(companyId, {
      from: ENTRY_DATE,
      to: ENTRY_DATE,
    });

    expect(report.revenue.total).toBe('1000.000000');
    expect(report.expenses.total).toBe('600.000000');
    expect(report.netProfit).toBe('400.000000');
    expect(report.revenue.rows.map((row) => row.code)).toContain('5001');
  });

  it('balances the balance sheet, carrying the unclosed profit into equity', async () => {
    if (!companyId) return;

    const report = await balanceSheet.execute(companyId, ENTRY_DATE);

    expect(report.difference).toBe('0.000000');
    expect(report.assets.total).toBe(report.totalLiabilitiesAndEquity);
    // Nothing has been closed yet, so the whole 400 sits on the derived line.
    expect(report.unclosedProfit).toBe('400.000000');
    const derived = report.equity.rows.find((row) => row.accountId === null);
    expect(derived?.amount).toBe('400.000000');

    // Assets: bank 1,130. The inventory credit of 600 leaves the account at
    // -600 here because this test posted a shipment without ever receiving
    // stock; §10 starts from an existing balance of 6,000.
    expect(report.assets.total).toBe('530.000000');
    expect(report.liabilities.total).toBe('130.000000');
    expect(report.equity.total).toBe('400.000000');
  });

  it('walks one account through its ledger, with a running balance', async () => {
    if (!companyId) return;

    const report = await generalLedger.execute(companyId, {
      accountId: arAccountId,
      from: ENTRY_DATE,
      to: ENTRY_DATE,
      limit: 100,
    });
    expect(report.ok).toBe(true);
    if (!report.ok) return;

    // The invoice debits AR 1,130 and the receipt credits it back.
    expect(report.value.openingBalance).toBe('0.000000');
    expect(report.value.rows).toHaveLength(2);
    expect(report.value.rows[0]?.debit).toBe('1130.000000');
    expect(report.value.rows[0]?.runningBalance).toBe('1130.000000');
    expect(report.value.rows[1]?.credit).toBe('1130.000000');
    expect(report.value.rows[1]?.runningBalance).toBe('0.000000');
    expect(report.value.closingBalance).toBe('0.000000');
    expect(report.value.rows.every((row) => row.docNo !== null)).toBe(true);
  });

  it('refuses to report on an account that does not exist', async () => {
    if (!companyId) return;

    const report = await generalLedger.execute(companyId, {
      accountId: uuidv7(),
      from: ENTRY_DATE,
      to: ENTRY_DATE,
      limit: 100,
    });
    expect(report.ok).toBe(false);
    if (!report.ok) {
      expect(report.error.code).toBe('ACCOUNTING.ACCOUNT_NOT_FOUND');
    }
  });

  it('offsets a posting and its reversal to nothing', async () => {
    if (!companyId) return;

    const expensesBefore = (
      await incomeStatement.execute(companyId, {
        from: ENTRY_DATE,
        to: ENTRY_DATE,
      })
    ).expenses.total;
    const rowsBefore = await ledgerRowCount();
    const before = new Set(
      (
        await handle.pool.query<RowDataPacket[]>(
          'select id from journal_entries where company_id = ? and entry_date = ?',
          [companyId, ENTRY_DATE],
        )
      )[0].map((row) => row.id as string),
    );

    await post('it_reversal', uuidv7(), 'Shortage to be reversed', {
      type: 'stocktakeShortage',
      amount: money('250'),
    });

    const afterPosting = await trialBalance.execute(companyId, {
      from: ENTRY_DATE,
      to: ENTRY_DATE,
    });
    expect(afterPosting.difference).toBe('0.000000');
    const expensesAfterPosting = (
      await incomeStatement.execute(companyId, {
        from: ENTRY_DATE,
        to: ENTRY_DATE,
      })
    ).expenses.total;
    // A shortage debits "Pending property gain or loss", which is an asset,
    // so it moves the balance sheet and not the income statement yet.
    expect(expensesAfterPosting).toBe(expensesBefore);

    const reversed = await reverseEntryPostedSince(before);
    expect(reversed).not.toBeNull();

    const afterReversal = await trialBalance.execute(companyId, {
      from: ENTRY_DATE,
      to: ENTRY_DATE,
    });
    expect(afterReversal.difference).toBe('0.000000');

    // The reversal carries a negative amount on the same side, so the two
    // cancel and the statements go back to the golden figures.
    const income = await incomeStatement.execute(companyId, { from: ENTRY_DATE, to: ENTRY_DATE });
    expect(income.expenses.total).toBe('600.000000');
    expect(income.netProfit).toBe('400.000000');
    const sheet = await balanceSheet.execute(companyId, ENTRY_DATE);
    expect(sheet.difference).toBe('0.000000');
    expect(sheet.unclosedProfit).toBe('400.000000');
    // The reversal really did post, rather than the test passing because
    // nothing happened: a reversed pair leaves no net movement, but the
    // ledger holds four more rows for the original and its mirror.
    expect(await ledgerRowCount()).toBe(rowsBefore + 4);
  });

  async function ledgerRowCount(): Promise<number> {
    const [rows] = await handle.pool.query<RowDataPacket[]>(
      'select count(*) as total from ledger_entries where company_id = ? and entry_date = ?',
      [companyId, ENTRY_DATE],
    );
    return Number(rows[0]?.total ?? 0);
  }

  /**
   * Writes the reversing rows the way the application does — same sides,
   * negated amounts, a new entry — so the reports see negative movements.
   */ async function reverseEntryPostedSince(before: ReadonlySet<string>): Promise<string | null> {
    const [created] = await handle.pool.query<RowDataPacket[]>(
      'select id, doc_no, memo from journal_entries where company_id = ? and entry_date = ?',
      [companyId, ENTRY_DATE],
    );
    const target = created.find((row) => !before.has(row.id as string));
    const originalId = target?.id as string | undefined;
    if (!originalId) {
      return null;
    }

    const [originalLines] = await handle.pool.query<RowDataPacket[]>(
      'select * from ledger_entries where journal_entry_id = ? order by line_no',
      [originalId],
    );
    const first = originalLines[0];
    if (!first) {
      return null;
    }

    const reversalId = uuidv7();
    await handle.pool.query(
      `insert into journal_entries
         (id, company_id, doc_no, entry_date, memo, status, reversal_of_id,
          source_type, source_id, source_event, posted_at, posted_by,
          created_at, created_by, updated_at, updated_by, version)
       values (?, ?, ?, ?, ?, 'posted', ?, 'journal_reversal', ?, 'reversed',
               utc_timestamp(3), ?, utc_timestamp(3), ?, utc_timestamp(3), ?, 1)`,
      [
        reversalId,
        companyId,
        `ITR-${reversalId.slice(0, 8)}`,
        ENTRY_DATE,
        `Reversal of ${originalLines.length} lines`,
        originalId,
        originalId,
        actorId,
        actorId,
        actorId,
      ],
    );
    for (const line of originalLines) {
      await handle.pool.query(
        `insert into ledger_entries
           (id, company_id, journal_entry_id, line_no, account_id, period_id,
            entry_date, debit_amount, credit_amount, created_at, created_by)
         values (?, ?, ?, ?, ?, ?, ?, ?, ?, utc_timestamp(3), ?)`,
        [
          uuidv7(),
          companyId,
          reversalId,
          line.line_no as number,
          line.account_id as string,
          line.period_id as string,
          ENTRY_DATE,
          line.debit_amount as string,
          line.credit_amount as string,
          actorId,
        ],
      );
    }
    // Negate on the same side, exactly as createReversal does.
    await handle.pool.query(
      `update ledger_entries
          set debit_amount = -debit_amount, credit_amount = -credit_amount
        where journal_entry_id = ?`,
      [reversalId],
    );
    return reversalId;
  }
});

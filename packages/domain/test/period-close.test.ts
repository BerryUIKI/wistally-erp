import { Money } from '@wistally/kernel';
import { describe, expect, it } from 'vitest';

import {
  type AccountTotals,
  type AccountType,
  FiscalPeriod,
  buildProfitAndLossClose,
  buildYearEndClose,
  firstOpenEarlierPeriod,
  naturalBalance,
} from '../src/index.js';

function money(value: string): Money {
  return Money.fromString(value, 'CNY');
}

function totals(
  accountId: string,
  code: string,
  type: AccountType,
  debit: string,
  credit: string,
): AccountTotals {
  return {
    accountId,
    code,
    name: `${code} account`,
    type,
    debitTotal: money(debit),
    creditTotal: money(credit),
  };
}

const PROFIT = 'profit-account';
const RETAINED = 'retained-account';

function debitTotalOf(lines: readonly { side: string; amount: Money }[]): Money {
  let total = Money.zero('CNY');
  for (const line of lines) {
    if (line.side === 'debit') {
      total = total.add(line.amount);
    }
  }
  return total;
}

function creditTotalOf(lines: readonly { side: string; amount: Money }[]): Money {
  let total = Money.zero('CNY');
  for (const line of lines) {
    if (line.side === 'credit') {
      total = total.add(line.amount);
    }
  }
  return total;
}

describe('profit and loss roll-over', () => {
  it('closes a profitable period into the profit account', () => {
    // docs/03 §10: revenue 1,000, cost of goods sold 600, profit 400.
    const lines = buildProfitAndLossClose(
      [
        totals('rev', '5001', 'revenue', '0', '1000'),
        totals('cogs', '5401', 'expense', '600', '0'),
      ],
      'CNY',
      PROFIT,
      'Current year profit',
    );

    expect(lines).toHaveLength(3);
    // Revenue is debited away, expenses credited away.
    expect(lines.find((line) => line.accountId === 'rev')).toMatchObject({
      side: 'debit',
      amount: money('1000'),
    });
    expect(lines.find((line) => line.accountId === 'cogs')).toMatchObject({
      side: 'credit',
      amount: money('600'),
    });
    expect(lines.find((line) => line.accountId === PROFIT)).toMatchObject({
      side: 'credit',
      amount: money('400'),
    });
    expect(debitTotalOf(lines).toStorageString()).toBe(creditTotalOf(lines).toStorageString());
  });

  it('debits the profit account when the period lost money', () => {
    const lines = buildProfitAndLossClose(
      [totals('rev', '5001', 'revenue', '0', '100'), totals('exp', '5601', 'expense', '300', '0')],
      'CNY',
      PROFIT,
      'Current year profit',
    );

    expect(lines.find((line) => line.accountId === PROFIT)).toMatchObject({
      side: 'debit',
      amount: money('200'),
    });
    expect(debitTotalOf(lines).toStorageString()).toBe('300.000000');
    expect(creditTotalOf(lines).toStorageString()).toBe('300.000000');
  });

  it('returns nothing when the period has no profit and loss movement', () => {
    expect(
      buildProfitAndLossClose(
        [totals('bank', '1002', 'asset', '1130', '0')],
        'CNY',
        PROFIT,
        'Current year profit',
      ),
    ).toEqual([]);
  });

  it('flips the side rather than writing a negative amount', () => {
    // A reversal left revenue on its unusual side: the account closes the
    // other way, and every amount in the entry stays positive.
    const lines = buildProfitAndLossClose(
      [totals('rev', '5001', 'revenue', '250', '0')],
      'CNY',
      PROFIT,
      'Current year profit',
    );

    const revenueLine = lines.find((line) => line.accountId === 'rev');
    expect(revenueLine).toMatchObject({ side: 'credit', amount: money('250') });
    // Revenue of -250 means a loss of 250.
    expect(lines.find((line) => line.accountId === PROFIT)).toMatchObject({
      side: 'debit',
      amount: money('250'),
    });
    expect(lines.every((line) => !line.amount.isNegative())).toBe(true);
    expect(debitTotalOf(lines).toStorageString()).toBe(creditTotalOf(lines).toStorageString());
  });

  it('balances across many accounts with a fractional result', () => {
    const lines = buildProfitAndLossClose(
      [
        totals('a', '5001', 'revenue', '0', '1333.333333'),
        totals('b', '5051', 'revenue', '0', '0.000001'),
        totals('c', '5401', 'expense', '777.777777', '0'),
      ],
      'CNY',
      PROFIT,
      'Current year profit',
    );
    expect(debitTotalOf(lines).toStorageString()).toBe(creditTotalOf(lines).toStorageString());
    expect(lines.find((line) => line.accountId === PROFIT)?.amount.toStorageString()).toBe(
      '555.555557',
    );
  });
});

describe('year-end close', () => {
  it('moves a credit balance out of the profit account into retained earnings', () => {
    const lines = buildYearEndClose(money('400'), PROFIT, RETAINED, 2026);
    expect(lines).toHaveLength(2);
    expect(lines[0]).toMatchObject({ accountId: PROFIT, side: 'debit', amount: money('400') });
    expect(lines[1]).toMatchObject({ accountId: RETAINED, side: 'credit', amount: money('400') });
  });

  it('moves an accumulated loss the other way', () => {
    const lines = buildYearEndClose(money('-150'), PROFIT, RETAINED, 2026);
    expect(lines[0]).toMatchObject({ accountId: PROFIT, side: 'credit', amount: money('150') });
    expect(lines[1]).toMatchObject({ accountId: RETAINED, side: 'debit', amount: money('150') });
  });

  it('writes nothing when the profit account is already empty', () => {
    expect(buildYearEndClose(money('0'), PROFIT, RETAINED, 2026)).toEqual([]);
  });
});

describe('fiscal period close', () => {
  function periodOf(status: 'open' | 'closed' | 'locked', id = 'p1') {
    return FiscalPeriod.rehydrate({
      id,
      companyId: 'c1',
      fiscalYear: 2026,
      periodNo: 3,
      startDate: '2026-03-01',
      endDate: '2026-03-31',
      status,
    });
  }

  it('closes an open period', () => {
    const closed = periodOf('open').close();
    expect(closed.ok).toBe(true);
    if (closed.ok) {
      expect(closed.value.snapshot.status).toBe('closed');
    }
  });

  it('refuses to close a period that is already closed', () => {
    const result = periodOf('closed').close();
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.error.code).toBe('ORG.PERIOD_ALREADY_CLOSED');
    }
  });

  it('refuses to close a locked period', () => {
    const result = periodOf('locked').close();
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.error.code).toBe('ORG.PERIOD_LOCKED');
    }
  });

  it('labels the period year-month', () => {
    expect(periodOf('open').label).toBe('2026-03');
  });
});

describe('close ordering', () => {
  const january = { id: 'jan', startDate: '2026-01-01', status: 'open' };
  const february = { id: 'feb', startDate: '2026-02-01', status: 'open' };
  const march = { id: 'mar', startDate: '2026-03-01', status: 'open' };

  it('reports the earliest period that is still open', () => {
    expect(firstOpenEarlierPeriod([january, february, march], march)).toMatchObject({ id: 'jan' });
  });

  it('allows closing once every earlier period is closed', () => {
    const periods = [{ ...january, status: 'closed' }, { ...february, status: 'closed' }, march];
    expect(firstOpenEarlierPeriod(periods, march)).toBeNull();
  });

  it('ignores later periods', () => {
    expect(firstOpenEarlierPeriod([january, march], january)).toBeNull();
  });

  it('skips the target itself', () => {
    expect(firstOpenEarlierPeriod([march], march)).toBeNull();
  });
});

describe('natural balance joins the close', () => {
  it('agrees with the report sign convention', () => {
    const row = totals('rev', '5001', 'revenue', '0', '1000');
    expect(naturalBalance(row).toStorageString()).toBe('1000.000000');
  });
});

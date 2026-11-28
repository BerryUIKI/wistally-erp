import { Money } from '@wistally/kernel';
import { describe, expect, it } from 'vitest';

import {
  type AccountTotals,
  type AccountType,
  isDebitPositive,
  naturalBalance,
  netProfitOf,
  signedBalance,
  sumAmounts,
} from '../src/index.js';

function total(type: AccountType, debit: string, credit: string): AccountTotals {
  return {
    accountId: `acc-${type}-${debit}`,
    code: '0000',
    name: 'Test account',
    type,
    debitTotal: Money.fromString(debit, 'CNY'),
    creditTotal: Money.fromString(credit, 'CNY'),
  };
}

describe('account balance direction', () => {
  it('treats assets and expenses as debit-positive', () => {
    expect(isDebitPositive('asset')).toBe(true);
    expect(isDebitPositive('expense')).toBe(true);
    expect(isDebitPositive('liability')).toBe(false);
    expect(isDebitPositive('equity')).toBe(false);
    expect(isDebitPositive('revenue')).toBe(false);
  });

  it('signs the trial balance balance as debit minus credit', () => {
    expect(signedBalance(total('asset', '600', '0')).toStorageString()).toBe('600.000000');
    expect(signedBalance(total('liability', '0', '130')).toStorageString()).toBe('-130.000000');
  });

  it('reports each account type in its own direction', () => {
    // The same movement reads positive for an asset and positive for a
    // liability, because the statements show each side the way it grows.
    expect(naturalBalance(total('asset', '600', '0')).toStorageString()).toBe('600.000000');
    expect(naturalBalance(total('liability', '0', '600')).toStorageString()).toBe('600.000000');
    expect(naturalBalance(total('revenue', '0', '1000')).toStorageString()).toBe('1000.000000');
    expect(naturalBalance(total('expense', '600', '0')).toStorageString()).toBe('600.000000');
    expect(naturalBalance(total('equity', '0', '400')).toStorageString()).toBe('400.000000');
  });

  it('lets a contra balance come out negative rather than clamping it', () => {
    // Accumulated depreciation is an asset-type account credited up: it must
    // reduce total assets, so the sign has to survive.
    expect(naturalBalance(total('asset', '0', '250')).toStorageString()).toBe('-250.000000');
  });
});

describe('net profit', () => {
  it('matches the golden sale in the core business model', () => {
    // docs/03 §10: revenue 1,000, cost of goods sold 600, gross profit 400.
    const rows = [total('revenue', '0', '1000'), total('expense', '600', '0')];
    expect(netProfitOf(rows, 'CNY').toStorageString()).toBe('400.000000');
  });

  it('ignores accounts that are not profit and loss', () => {
    const rows = [
      total('revenue', '0', '1000'),
      total('expense', '600', '0'),
      total('asset', '60000', '0'),
      total('liability', '0', '999'),
      total('equity', '0', '123'),
    ];
    expect(netProfitOf(rows, 'CNY').toStorageString()).toBe('400.000000');
  });

  it('cancels a reversal, which arrives as a negative movement on the same side', () => {
    // docs/03 §5.3: a reversal is a new entry with the original's sides and
    // negated amounts, so a 600 credit and a 600 reversal credit add to zero.
    const rows = [total('revenue', '0', '1000'), total('revenue', '0', '-1000')];
    expect(netProfitOf(rows, 'CNY').toStorageString()).toBe('0.000000');
    expect(signedBalance(rows[0] as AccountTotals).toStorageString()).toBe('-1000.000000');
  });

  it('returns zero when the period holds no profit and loss movement', () => {
    expect(netProfitOf([], 'CNY').toStorageString()).toBe('0.000000');
  });
});

describe('sumAmounts', () => {
  it('adds exact decimals without going through a float', () => {
    const total = sumAmounts(
      ['0.1', '0.2'].map((value) => Money.fromString(value, 'CNY')),
      'CNY',
    );
    expect(total.toStorageString()).toBe('0.300000');
  });

  it('returns zero in the given currency for an empty list', () => {
    const total = sumAmounts([], 'CNY');
    expect(total.toStorageString()).toBe('0.000000');
    expect(total.currency).toBe('CNY');
  });
});

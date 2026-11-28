import { Money } from '@wistally/kernel';

import type { AccountType } from './model/account.js';

/** One account's movement over a range, joined with the account itself. */
export interface AccountTotals {
  readonly accountId: string;
  readonly code: string;
  readonly name: string;
  readonly type: AccountType;
  readonly debitTotal: Money;
  readonly creditTotal: Money;
}

/**
 * Assets and expenses grow on the debit side; liabilities, equity and revenue
 * grow on the credit side. This is the only place that rule is written down
 * for reporting: the ledger stores amounts unsigned per side.
 */
export function isDebitPositive(type: AccountType): boolean {
  return type === 'asset' || type === 'expense';
}

/** debit − credit. The trial balance shows this, negative on credit accounts. */
export function signedBalance(row: AccountTotals): Money {
  return row.debitTotal.sub(row.creditTotal);
}

/**
 * The balance in the account's own direction, so a report shows assets,
 * liabilities and revenue as positive figures. A contra balance comes out
 * negative, which is meaningful rather than an error: accumulated depreciation
 * sits on the debit side of an asset-type account and must reduce it.
 */
export function naturalBalance(row: AccountTotals): Money {
  const signed = signedBalance(row);
  return isDebitPositive(row.type) ? signed : signed.negate();
}

/** Revenue less expenses, both in their natural direction. */
export function netProfitOf(rows: readonly AccountTotals[], currency: string): Money {
  let profit = Money.zero(currency);
  for (const row of rows) {
    if (row.type !== 'revenue' && row.type !== 'expense') {
      continue;
    }
    const amount = naturalBalance(row);
    profit = row.type === 'revenue' ? profit.add(amount) : profit.sub(amount);
  }
  return profit;
}

/** Sums a list of amounts, or zero in `currency` when the list is empty. */
export function sumAmounts(amounts: readonly Money[], currency: string): Money {
  let total = Money.zero(currency);
  for (const amount of amounts) {
    total = total.add(amount);
  }
  return total;
}

import { Money } from '@wistally/kernel';

import type { JournalSide } from './model/journal-entry.js';
import type { AccountTotals } from './reports.js';
import { naturalBalance } from './reports.js';

/** One line of a closing entry, before it becomes a journal line. */
export interface PeriodCloseLine {
  readonly accountId: string;
  readonly side: JournalSide;
  readonly amount: Money;
  readonly memo: string;
}

function opposite(side: JournalSide): JournalSide {
  return side === 'debit' ? 'credit' : 'debit';
}

/**
 * Places an amount on the side it should be read from.
 *
 * Closing entries are read by accountants, so an expense account is credited
 * by a positive figure rather than debited by a negative one. When the natural
 * balance itself is negative — a reversal left the account on its unusual side
 * — the entry flips instead of writing a red line, which keeps every amount
 * positive and the entry netting to zero.
 */
function closedAmount(
  amount: Money,
  naturalSide: JournalSide,
  memo: string,
  accountId: string,
): PeriodCloseLine {
  return {
    accountId,
    side: amount.isNegative() ? opposite(naturalSide) : naturalSide,
    amount: amount.isNegative() ? amount.negate() : amount,
    memo,
  };
}

/**
 * The period's profit and loss, rolled into the current-year profit account.
 *
 * Revenue accounts are debited by their balance and expense accounts credited
 * by theirs, which zeroes every profit and loss account for the period. The
 * difference lands on the profit account: a credit when the period made money,
 * a debit when it lost money. A period with nothing to close returns no lines.
 */
export function buildProfitAndLossClose(
  totals: readonly AccountTotals[],
  currency: string,
  profitAccountId: string,
  profitAccountName: string,
): PeriodCloseLine[] {
  const lines: PeriodCloseLine[] = [];
  let profit = Money.zero(currency);

  for (const row of totals) {
    if (row.type !== 'revenue' && row.type !== 'expense') {
      continue;
    }
    const amount = naturalBalance(row);
    if (amount.isZero()) {
      continue;
    }
    // Revenue sits credit-side and is debited to close it; expenses mirror.
    const naturalSide: JournalSide = row.type === 'revenue' ? 'debit' : 'credit';
    lines.push(closedAmount(amount, naturalSide, `Close ${row.code} ${row.name}`, row.accountId));
    profit = row.type === 'revenue' ? profit.add(amount) : profit.sub(amount);
  }

  if (lines.length === 0) {
    return [];
  }

  const profitAmount = profit.isNegative() ? profit.negate() : profit;
  if (!profitAmount.isZero()) {
    lines.push({
      accountId: profitAccountId,
      side: profit.isNegative() ? 'debit' : 'credit',
      amount: profitAmount,
      memo: `Period result to ${profitAccountName}`,
    });
  }
  return lines;
}

/**
 * The year-end close: whatever the current-year profit account holds becomes
 * retained earnings, so the next year starts from a clean profit account.
 *
 * `currentProfitBalance` is the balance after the period close has already run,
 * in its natural direction (positive while the year was profitable).
 */
export function buildYearEndClose(
  currentProfitBalance: Money,
  profitAccountId: string,
  retainedAccountId: string,
  fiscalYear: number,
): PeriodCloseLine[] {
  if (currentProfitBalance.isZero()) {
    return [];
  }
  const magnitude = currentProfitBalance.isNegative()
    ? currentProfitBalance.negate()
    : currentProfitBalance;
  // A credit balance is debited away into retained earnings; a debit balance
  // (an accumulated loss) is credited away.
  return [
    {
      accountId: profitAccountId,
      side: currentProfitBalance.isNegative() ? 'credit' : 'debit',
      amount: magnitude,
      memo: `Close the ${fiscalYear} current year profit`,
    },
    {
      accountId: retainedAccountId,
      side: currentProfitBalance.isNegative() ? 'debit' : 'credit',
      amount: magnitude,
      memo: `Year ${fiscalYear} result to retained earnings`,
    },
  ];
}

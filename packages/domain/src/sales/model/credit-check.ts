import type { Result } from '@wistally/kernel';
import { Money, failWith, ok } from '@wistally/kernel';

import type { CreditCheckMode } from '../../org/model/credit-policy.js';

export interface CreditCheckInput {
  readonly mode: CreditCheckMode;
  /** What the customer already owes: the receivable open items' remaining amounts. */
  readonly outstanding: Money;
  /** This order's gross amount. */
  readonly orderGross: Money;
  /** Zero means no limit is on file, and the check passes. */
  readonly limit: Money;
}

export type CreditVerdict = 'ok' | 'warning' | 'breach';

export interface CreditAssessment {
  readonly verdict: CreditVerdict;
  readonly mode: CreditCheckMode;
  readonly outstanding: Money;
  readonly orderGross: Money;
  readonly limit: Money;
  /** Outstanding plus this order: what the customer would owe after approving. */
  readonly exposure: Money;
  /** How far the exposure runs past the limit; zero when it does not. */
  readonly exceededBy: Money;
}

/**
 * Compares what a customer would owe against the credit limit on file.
 *
 * The limit is measured on gross amounts, because that is what the receivable
 * will be. A zero limit means "not set" rather than "no credit at all": most
 * parties have no limit and must still be able to order.
 */
export function checkCredit(input: CreditCheckInput): Result<CreditAssessment> {
  const { limit, mode, orderGross, outstanding } = input;
  if (limit.currency !== orderGross.currency || outstanding.currency !== orderGross.currency) {
    return failWith('SALES.CREDIT_CURRENCY_MISMATCH', 'The credit check mixes currencies', {
      orderCurrency: orderGross.currency,
      limitCurrency: limit.currency,
      outstandingCurrency: outstanding.currency,
    });
  }

  const exposure = outstanding.add(orderGross);
  const exceededBy =
    exposure.compare(limit) > 0 ? exposure.sub(limit) : Money.zero(exposure.currency);
  const overLimit = !limit.isZero() && !exceededBy.isZero();

  let verdict: CreditVerdict = 'ok';
  if (overLimit) {
    verdict = mode === 'warn' ? 'warning' : mode === 'block' ? 'breach' : 'ok';
  }

  return ok({
    verdict,
    mode,
    outstanding,
    orderGross,
    limit,
    exposure,
    exceededBy: overLimit ? exceededBy : Money.zero(exposure.currency),
  });
}

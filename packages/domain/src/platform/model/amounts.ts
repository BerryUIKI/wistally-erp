import type { Result } from '@wistally/kernel';
import { Money, Quantity, failWith, ok } from '@wistally/kernel';

/** Tax rates are stored with six decimals, matching their decimal columns. */
export const TAX_RATE_SCALE = 6;
const TAX_RATE_FACTOR = 10n ** BigInt(TAX_RATE_SCALE);
const ONE = Quantity.fromString('1');

/**
 * Parses a tax rate into a 0..1 quantity.
 *
 * A rate is not an `ExchangeRate`: zero is legal here (zero-rated supplies),
 * which that primitive refuses.
 */
export function parseTaxRate(value: string): Result<Quantity> {
  let rate: Quantity;
  try {
    rate = Quantity.fromString(value);
  } catch {
    return failWith('PURCHASING.INVALID_TAX_RATE', 'Use a tax rate with up to six decimals', {
      value,
    });
  }
  if (rate.isNegative()) {
    return failWith('PURCHASING.INVALID_TAX_RATE', 'A tax rate cannot be negative', { value });
  }
  if (rate.compare(ONE) > 0) {
    return failWith('PURCHASING.INVALID_TAX_RATE', 'A tax rate is at most 1', { value });
  }
  return ok(rate);
}

export interface LineAmounts {
  readonly net: Money;
  readonly tax: Money;
  readonly gross: Money;
}

/**
 * The line-level calculation of `docs/03 §5.4`.
 *
 * `net = round(qty × unit_price, 6)` and `tax = round(net × rate, 6)`, both
 * rounded once, half to even. The unit price is tax exclusive; the gross is
 * exactly their sum, so the document total can never disagree with its lines.
 */
export function lineAmounts(
  quantity: Quantity,
  unitPrice: Money,
  taxRate: Quantity,
): Result<LineAmounts> {
  if (quantity.isZero() || quantity.isNegative()) {
    return failWith('PURCHASING.INVALID_QUANTITY', 'A quantity must be greater than zero');
  }
  if (unitPrice.isNegative()) {
    return failWith('PURCHASING.INVALID_UNIT_PRICE', 'A unit price cannot be negative');
  }
  const net = unitPrice.mulByQuantity(quantity);
  const tax = taxOn(net, taxRate);
  return ok({ net, tax, gross: net.add(tax) });
}

/** Tax on a net amount at the given rate, rounded once at six decimals. */
export function taxOn(net: Money, taxRate: Quantity): Money {
  return net.mulByRatio(taxRate.micro, TAX_RATE_FACTOR);
}

export interface AmountTotals {
  readonly net: Money;
  readonly tax: Money;
  readonly gross: Money;
}

/** Sums line amounts; the empty list totals to zero in the given currency. */
export function sumLineAmounts(
  amounts: readonly Pick<LineAmounts, 'net' | 'tax' | 'gross'>[],
  currency: string,
): AmountTotals {
  let net = Money.zero(currency);
  let tax = Money.zero(currency);
  let gross = Money.zero(currency);
  for (const amount of amounts) {
    net = net.add(amount.net);
    tax = tax.add(amount.tax);
    gross = gross.add(amount.gross);
  }
  return { net, tax, gross };
}

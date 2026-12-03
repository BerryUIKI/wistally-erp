/** How the money moved: through the bank or in cash. */
export const PAYMENT_METHODS = ['bank', 'cash'] as const;

export type PaymentMethod = (typeof PAYMENT_METHODS)[number];

export function isPaymentMethod(value: string): value is PaymentMethod {
  return (PAYMENT_METHODS as readonly string[]).includes(value);
}

/** The posting-rule bank key a method resolves to. */
export function bankKeyOf(method: PaymentMethod): 'bank.default' | 'cash.default' {
  return method === 'cash' ? 'cash.default' : 'bank.default';
}

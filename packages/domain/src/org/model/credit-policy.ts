/**
 * How the company treats a sales order that takes a customer past the credit
 * limit on file.
 *
 * `off` never checks, `warn` lets the order through and records the warning,
 * `block` refuses the approval. It is a company setting so the policy can
 * change without a deployment.
 */
export const CREDIT_CHECK_MODES = ['off', 'warn', 'block'] as const;

export type CreditCheckMode = (typeof CREDIT_CHECK_MODES)[number];

export function isCreditCheckMode(value: string): value is CreditCheckMode {
  return (CREDIT_CHECK_MODES as readonly string[]).includes(value);
}

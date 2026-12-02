import type { Tx } from '@wistally/kernel';

import type { CreditCheckMode } from '../model/credit-policy.js';

export interface CompanySummary {
  readonly id: string;
  readonly code: string;
  readonly name: string;
  readonly baseCurrency: string;
  readonly timezone: string;
  /** How sales order approval treats a customer past its credit limit. */
  readonly creditCheckMode: CreditCheckMode;
}

/** Read-only access to the legal entity that owns the data. */
export interface CompanyRepository {
  findById(tx: Tx, companyId: string): Promise<CompanySummary | null>;
}

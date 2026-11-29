import type { Result } from '@wistally/kernel';
import { failWith, ok } from '@wistally/kernel';

export const FISCAL_PERIOD_STATUSES = ['open', 'closed', 'locked'] as const;
export type FiscalPeriodStatus = (typeof FISCAL_PERIOD_STATUSES)[number];

export interface FiscalPeriodProps {
  readonly id: string;
  readonly companyId: string;
  readonly fiscalYear: number;
  readonly periodNo: number;
  readonly startDate: string;
  readonly endDate: string;
  readonly status: FiscalPeriodStatus;
}

/**
 * The window in which postings are allowed.
 *
 * Closing is one-way: `closed` is terminal, because the MVP does not offer a
 * reopen. A correction after the close is a reversing entry into the currently
 * open period, which keeps the closed period's statements reproducible.
 */
export class FiscalPeriod {
  private constructor(private readonly props: FiscalPeriodProps) {}

  static rehydrate(props: FiscalPeriodProps): FiscalPeriod {
    return new FiscalPeriod(props);
  }

  /**
   * Moves to `closed`. The caller has already verified that no earlier period
   * is still open, because that check needs the company's whole calendar.
   */
  close(): Result<FiscalPeriod> {
    if (this.props.status === 'locked') {
      return failWith('ORG.PERIOD_LOCKED', 'This period is locked and cannot be closed');
    }
    if (this.props.status === 'closed') {
      return failWith('ORG.PERIOD_ALREADY_CLOSED', 'This period is already closed', {
        period: this.label,
      });
    }
    return ok(new FiscalPeriod({ ...this.props, status: 'closed' }));
  }

  get label(): string {
    return `${this.props.fiscalYear}-${String(this.props.periodNo).padStart(2, '0')}`;
  }

  get snapshot(): Readonly<FiscalPeriodProps> {
    return this.props;
  }
}

export function isFiscalPeriodStatus(value: string): value is FiscalPeriodStatus {
  return (FISCAL_PERIOD_STATUSES as readonly string[]).includes(value);
}

/**
 * The first earlier period that is still open, if any.
 *
 * Periods cannot be closed out of order: closing March while January is open
 * would let a January correction land after March's statements were issued.
 * `periods` must be ordered by start date.
 */
export function firstOpenEarlierPeriod(
  periods: readonly { readonly id: string; readonly startDate: string; readonly status: string }[],
  target: { readonly id: string; readonly startDate: string },
): { readonly id: string; readonly startDate: string } | null {
  for (const period of periods) {
    if (period.startDate >= target.startDate) {
      break;
    }
    if (period.id === target.id) {
      continue;
    }
    if (period.status === 'open') {
      return period;
    }
  }
  return null;
}

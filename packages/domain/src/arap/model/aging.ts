/**
 * Aging buckets for open items (`docs/03 §4.3`).
 *
 * An item due today is not yet overdue: the customer still has the whole day.
 * Only from the day after the due date does it fall into 1–30.
 */
export const AGING_BUCKETS = ['notDue', 'due1to30', 'due31to60', 'due61to90', 'over90'] as const;

export type AgingBucket = (typeof AGING_BUCKETS)[number];

const DAY_MS = 86_400_000;

/** UTC day number of a `YYYY-MM-DD` business date, safe from time zones. */
function dayNumber(date: string): number {
  const year = Number(date.slice(0, 4));
  const month = Number(date.slice(5, 7));
  const day = Number(date.slice(8, 10));
  return Math.floor(Date.UTC(year, month - 1, day) / DAY_MS);
}

/** Whole days from `dueDate` to `asOf`; zero or negative means not overdue yet. */
export function daysOverdue(dueDate: string, asOf: string): number {
  return dayNumber(asOf) - dayNumber(dueDate);
}

export function agingBucketOf(dueDate: string, asOf: string): AgingBucket {
  const days = daysOverdue(dueDate, asOf);
  if (days <= 0) {
    return 'notDue';
  }
  if (days <= 30) {
    return 'due1to30';
  }
  if (days <= 60) {
    return 'due31to60';
  }
  if (days <= 90) {
    return 'due61to90';
  }
  return 'over90';
}

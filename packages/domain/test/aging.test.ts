import { describe, expect, it } from 'vitest';

import { agingBucketOf, daysOverdue } from '../src/index.js';

const AS_OF = '2026-12-31';

describe('aging buckets', () => {
  it('treats the due date itself as not yet overdue', () => {
    expect(agingBucketOf('2026-12-31', AS_OF)).toBe('notDue');
    expect(agingBucketOf('2027-01-15', AS_OF)).toBe('notDue');
    expect(daysOverdue('2027-01-15', AS_OF)).toBe(-15);
  });

  it('splits overdue days at the documented boundaries', () => {
    expect(agingBucketOf('2026-12-30', AS_OF)).toBe('due1to30');
    expect(agingBucketOf('2026-12-01', AS_OF)).toBe('due1to30');
    expect(agingBucketOf('2026-11-30', AS_OF)).toBe('due31to60');
    expect(agingBucketOf('2026-11-01', AS_OF)).toBe('due31to60');
    expect(agingBucketOf('2026-10-31', AS_OF)).toBe('due61to90');
    expect(agingBucketOf('2026-10-02', AS_OF)).toBe('due61to90');
    expect(agingBucketOf('2026-10-01', AS_OF)).toBe('over90');
  });

  it('counts whole days without time-zone drift', () => {
    expect(daysOverdue('2026-12-01', AS_OF)).toBe(30);
    expect(daysOverdue('2026-11-30', AS_OF)).toBe(31);
    expect(daysOverdue('2026-12-31', AS_OF)).toBe(0);
  });
});

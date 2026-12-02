import { describe, expect, it } from 'vitest';

import { addDays } from '../src/index.js';

describe('addDays', () => {
  it('moves within a month', () => {
    expect(addDays('2026-06-01', 30)).toBe('2026-07-01');
    expect(addDays('2026-06-01', 0)).toBe('2026-06-01');
  });

  it('crosses a year boundary', () => {
    expect(addDays('2026-12-20', 15)).toBe('2027-01-04');
  });

  it('handles a leap day', () => {
    expect(addDays('2028-02-28', 1)).toBe('2028-02-29');
    expect(addDays('2028-02-28', 2)).toBe('2028-03-01');
    expect(addDays('2026-02-28', 1)).toBe('2026-03-01');
  });

  it('moves backwards with a negative count', () => {
    expect(addDays('2026-03-01', -1)).toBe('2026-02-28');
  });

  it('refuses something that is not a real business date', () => {
    expect(() => addDays('2026-02-30', 1)).toThrow();
    expect(() => addDays('2026-6-1', 1)).toThrow();
    expect(() => addDays('2026-06-01', 1.5)).toThrow();
  });
});

import { Money } from '@wistally/kernel';
import { describe, expect, it } from 'vitest';

import { checkCredit } from '../src/index.js';

const CURRENCY = 'CNY';

function money(value: string): Money {
  return Money.fromString(value, CURRENCY);
}

describe('credit check', () => {
  it('passes when the order stays inside the limit', () => {
    const assessment = checkCredit({
      mode: 'block',
      outstanding: money('100'),
      orderGross: money('40'),
      limit: money('200'),
    });
    if (!assessment.ok) throw new Error(assessment.error.message);
    expect(assessment.value.verdict).toBe('ok');
    expect(assessment.value.exposure.toStorageString()).toBe('140.000000');
    expect(assessment.value.exceededBy.isZero()).toBe(true);
  });

  it('warns instead of refusing in warn mode', () => {
    const assessment = checkCredit({
      mode: 'warn',
      outstanding: money('180'),
      orderGross: money('50'),
      limit: money('200'),
    });
    if (!assessment.ok) throw new Error(assessment.error.message);
    expect(assessment.value.verdict).toBe('warning');
    expect(assessment.value.exceededBy.toStorageString()).toBe('30.000000');
  });

  it('refuses in block mode', () => {
    const assessment = checkCredit({
      mode: 'block',
      outstanding: money('180'),
      orderGross: money('50'),
      limit: money('200'),
    });
    if (!assessment.ok) throw new Error(assessment.error.message);
    expect(assessment.value.verdict).toBe('breach');
    expect(assessment.value.exceededBy.toStorageString()).toBe('30.000000');
  });

  it('passes when the check is off', () => {
    const assessment = checkCredit({
      mode: 'off',
      outstanding: money('500'),
      orderGross: money('500'),
      limit: money('100'),
    });
    if (!assessment.ok) throw new Error(assessment.error.message);
    expect(assessment.value.verdict).toBe('ok');
  });

  it('treats a zero limit as no limit on file', () => {
    const assessment = checkCredit({
      mode: 'block',
      outstanding: money('500'),
      orderGross: money('500'),
      limit: money('0'),
    });
    if (!assessment.ok) throw new Error(assessment.error.message);
    expect(assessment.value.verdict).toBe('ok');
    expect(assessment.value.exceededBy.isZero()).toBe(true);
  });

  it('refuses to compare different currencies', () => {
    const assessment = checkCredit({
      mode: 'warn',
      outstanding: money('10'),
      orderGross: money('10'),
      limit: Money.fromString('100', 'USD'),
    });
    expect(assessment.ok).toBe(false);
    if (assessment.ok) return;
    expect(assessment.error.code).toBe('SALES.CREDIT_CURRENCY_MISMATCH');
  });
});

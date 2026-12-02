import { Money } from '@wistally/kernel';
import { describe, expect, it } from 'vitest';

import { OpenItem } from '../src/index.js';

const base = {
  id: '0193a8f2-7c31-7a2e-9f4d-000000000051',
  companyId: '0193a8f2-7c31-7a2e-9f4d-000000000002',
  partyId: '0193a8f2-7c31-7a2e-9f4d-000000000003',
  type: 'payable' as const,
  sourceType: 'purchase_invoice' as const,
  sourceId: '0193a8f2-7c31-7a2e-9f4d-000000000052',
  sourceNo: 'PI-202606-0001',
  docDate: '2026-06-20',
  dueDate: '2026-07-20',
  currency: 'CNY',
  actorId: '0193a8f2-7c31-7a2e-9f4d-000000000005',
  now: new Date('2026-06-20T02:00:00.000Z'),
};

function money(value: string): Money {
  return Money.fromString(value, 'CNY');
}

describe('open item', () => {
  it('opens whole: nothing settled, everything remaining', () => {
    const created = OpenItem.create({ ...base, totalAmount: money('58.76') });
    if (!created.ok) throw new Error(created.error.message);
    const item = created.value.snapshot;
    expect(item.status).toBe('open');
    expect(item.totalAmount.toStorageString()).toBe('58.760000');
    expect(item.settledAmount.toStorageString()).toBe('0.000000');
    expect(item.remainingAmount.toStorageString()).toBe('58.760000');
    expect(item.dueDate).toBe('2026-07-20');
  });

  it('treats a zero invoice as settled', () => {
    const created = OpenItem.create({ ...base, totalAmount: money('0') });
    if (!created.ok) throw new Error(created.error.message);
    expect(created.value.snapshot.status).toBe('settled');
  });

  it('refuses a due date before the invoice date', () => {
    const created = OpenItem.create({
      ...base,
      dueDate: '2026-06-19',
      totalAmount: money('10'),
    });
    expect(created.ok).toBe(false);
    if (created.ok) return;
    expect(created.error.code).toBe('ARAP.INVALID_DUE_DATE');
  });

  it('refuses a negative amount and a missing source', () => {
    const negative = OpenItem.create({ ...base, totalAmount: money('-1') });
    expect(negative.ok).toBe(false);

    const noSource = OpenItem.create({ ...base, sourceNo: ' ', totalAmount: money('10') });
    expect(noSource.ok).toBe(false);
    if (noSource.ok) return;
    expect(noSource.error.code).toBe('ARAP.SOURCE_REQUIRED');
  });
});

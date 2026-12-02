import { Money, Quantity } from '@wistally/kernel';
import { describe, expect, it } from 'vitest';

import {
  type CreateSalesOrderInput,
  SalesOrder,
  type SalesOrderLineInput,
  parseTaxRate,
} from '../src/index.js';

const CURRENCY = 'CNY';
const base = {
  companyId: '0193a8f2-7c31-7a2e-9f4d-000000000102',
  customerPartyId: '0193a8f2-7c31-7a2e-9f4d-000000000103',
  warehouseId: '0193a8f2-7c31-7a2e-9f4d-000000000104',
  actorId: '0193a8f2-7c31-7a2e-9f4d-000000000105',
  currency: CURRENCY,
  orderDate: '2026-06-01',
  expectedDate: '2026-06-10',
  note: null,
};
const LINE_A = '0193a8f2-7c31-7a2e-9f4d-000000000121';
const ITEM_A = '0193a8f2-7c31-7a2e-9f4d-000000000111';

function money(value: string): Money {
  return Money.fromString(value, CURRENCY);
}

function quantity(value: string): Quantity {
  return Quantity.fromString(value);
}

function rate(value: string): Quantity {
  const parsed = parseTaxRate(value);
  if (!parsed.ok) throw new Error(parsed.error.message);
  return parsed.value;
}

function line(quantityValue = '10', price = '12.5'): SalesOrderLineInput {
  return {
    id: LINE_A,
    itemId: ITEM_A,
    quantity: quantity(quantityValue),
    unitPrice: money(price),
    taxRate: rate('0.13'),
  };
}

function orderInput(overrides: Partial<CreateSalesOrderInput> = {}): CreateSalesOrderInput {
  return {
    ...base,
    id: '0193a8f2-7c31-7a2e-9f4d-000000000101',
    docNo: 'SO-202606-0001',
    lines: [line()],
    now: new Date('2026-06-01T02:00:00.000Z'),
    ...overrides,
  };
}

function draft(): SalesOrder {
  const created = SalesOrder.create(orderInput());
  if (!created.ok) throw new Error(created.error.message);
  return created.value;
}

function approved(): SalesOrder {
  const submitted = draft().submit({ actorId: base.actorId, now: new Date() });
  if (!submitted.ok) throw new Error(submitted.error.message);
  const approvedOrder = submitted.value.approve({ actorId: base.actorId, now: new Date() });
  if (!approvedOrder.ok) throw new Error(approvedOrder.error.message);
  return approvedOrder.value;
}

describe('sales order', () => {
  it('prices the lines and totals the order', () => {
    const order = draft().snapshot;
    expect(order.status).toBe('draft');
    expect(order.docNo).toBe('SO-202606-0001');
    expect(order.lines[0]?.netAmount.toStorageString()).toBe('125.000000');
    expect(order.lines[0]?.taxAmount.toStorageString()).toBe('16.250000');
    expect(order.grossAmount.toStorageString()).toBe('141.250000');
    expect(order.lines[0]?.deliveredQuantity.toStorageString()).toBe('0.000000');
  });

  it('edits a draft and keeps the original line ids replaceable', () => {
    const edited = draft().updateDraft({
      ...base,
      lines: [line('4', '10')],
      actorId: base.actorId,
      now: new Date(),
    });
    if (!edited.ok) throw new Error(edited.error.message);
    expect(edited.value.snapshot.grossAmount.toStorageString()).toBe('45.200000');
    expect(edited.value.snapshot.version).toBe(2);
  });

  it('refuses edits once submitted', () => {
    const submitted = draft().submit({ actorId: base.actorId, now: new Date() });
    if (!submitted.ok) throw new Error(submitted.error.message);
    const edited = submitted.value.updateDraft({
      ...base,
      lines: [line('4', '10')],
      actorId: base.actorId,
      now: new Date(),
    });
    expect(edited.ok).toBe(false);
    if (edited.ok) return;
    expect(edited.error.code).toBe('SALES.ORDER_NOT_DRAFT');
  });

  it('walks draft → submitted → approved and refuses impossible transitions', () => {
    const drafted = draft();
    const submitted = drafted.submit({ actorId: base.actorId, now: new Date() });
    if (!submitted.ok) throw new Error(submitted.error.message);
    const approvedOrder = submitted.value.approve({ actorId: base.actorId, now: new Date() });
    if (!approvedOrder.ok) throw new Error(approvedOrder.error.message);
    expect(approvedOrder.value.snapshot.status).toBe('approved');
    expect(approvedOrder.value.snapshot.approvedBy).toBe(base.actorId);

    const again = approvedOrder.value.submit({ actorId: base.actorId, now: new Date() });
    expect(again.ok).toBe(false);
    if (again.ok) return;
    expect(again.error.code).toBe('SALES.INVALID_STATE');
  });

  it('accumulates deliveries and refuses over-delivery in total', () => {
    const order = approved();
    const lineId = order.snapshot.lines[0]?.id ?? '';
    const first = order.recordDelivery([{ lineId, quantity: quantity('4') }], {
      actorId: base.actorId,
      now: new Date(),
    });
    if (!first.ok) throw new Error(first.error.message);
    const deliveredLine = first.value.snapshot.lines[0];
    if (!deliveredLine) throw new Error('the order lost its line');
    expect(deliveredLine.deliveredQuantity.toStorageString()).toBe('4.000000');
    expect(first.value.remainingQuantity(deliveredLine).toStorageString()).toBe('6.000000');

    const over = first.value.recordDelivery([{ lineId, quantity: quantity('7') }], {
      actorId: base.actorId,
      now: new Date(),
    });
    expect(over.ok).toBe(false);
    if (over.ok) return;
    expect(over.error.code).toBe('SALES.OVER_DELIVERY');
  });

  it('refuses delivery against an unapproved order', () => {
    const lineId = draft().snapshot.lines[0]?.id ?? '';
    const recorded = draft().recordDelivery([{ lineId, quantity: quantity('1') }], {
      actorId: base.actorId,
      now: new Date(),
    });
    expect(recorded.ok).toBe(false);
    if (recorded.ok) return;
    expect(recorded.error.code).toBe('SALES.ORDER_NOT_APPROVED');
  });

  it('releases delivered quantities without going below zero', () => {
    const order = approved();
    const lineId = order.snapshot.lines[0]?.id ?? '';
    const delivered = order.recordDelivery([{ lineId, quantity: quantity('4') }], {
      actorId: base.actorId,
      now: new Date(),
    });
    if (!delivered.ok) throw new Error(delivered.error.message);
    const released = delivered.value.releaseDelivery([{ lineId, quantity: quantity('3') }], {
      actorId: base.actorId,
      now: new Date(),
    });
    if (!released.ok) throw new Error(released.error.message);
    expect(released.value.snapshot.lines[0]?.deliveredQuantity.toStorageString()).toBe('1.000000');

    const tooMuch = released.value.releaseDelivery([{ lineId, quantity: quantity('2') }], {
      actorId: base.actorId,
      now: new Date(),
    });
    expect(tooMuch.ok).toBe(false);
    if (tooMuch.ok) return;
    expect(tooMuch.error.code).toBe('SALES.DELIVERED_BELOW_ZERO');
  });

  it('validates the dates and refuses duplicate items', () => {
    const badDate = SalesOrder.create(orderInput({ orderDate: '2026-02-30' }));
    expect(badDate.ok).toBe(false);

    const beforeOrder = SalesOrder.create(
      orderInput({ expectedDate: '2026-05-01', now: new Date() }),
    );
    expect(beforeOrder.ok).toBe(false);

    const duplicate = SalesOrder.create(
      orderInput({
        lines: [
          line(),
          {
            id: '0193a8f2-7c31-7a2e-9f4d-000000000122',
            itemId: ITEM_A,
            quantity: quantity('1'),
            unitPrice: money('1'),
            taxRate: rate('0'),
          },
        ],
      }),
    );
    expect(duplicate.ok).toBe(false);
    if (duplicate.ok) return;
    expect(duplicate.error.code).toBe('SALES.DUPLICATE_ITEM');
  });
});

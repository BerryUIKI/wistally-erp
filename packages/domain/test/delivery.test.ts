import { Money, Quantity } from '@wistally/kernel';
import { describe, expect, it } from 'vitest';

import {
  type CreateDeliveryInput,
  type CreateSalesOrderInput,
  Delivery,
  SalesOrder,
  buildPostingLines,
  parseTaxRate,
} from '../src/index.js';

const CURRENCY = 'CNY';
const ACTOR = '0193a8f2-7c31-7a2e-9f4d-000000000205';
const ORDER_LINE = '0193a8f2-7c31-7a2e-9f4d-000000000221';
const ITEM = '0193a8f2-7c31-7a2e-9f4d-000000000211';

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

function approvedOrder(quantityValue = '10'): SalesOrder {
  const input: CreateSalesOrderInput = {
    id: '0193a8f2-7c31-7a2e-9f4d-000000000201',
    companyId: '0193a8f2-7c31-7a2e-9f4d-000000000202',
    docNo: 'SO-202606-0001',
    customerPartyId: '0193a8f2-7c31-7a2e-9f4d-000000000203',
    warehouseId: '0193a8f2-7c31-7a2e-9f4d-000000000204',
    orderDate: '2026-06-01',
    expectedDate: null,
    note: null,
    currency: CURRENCY,
    lines: [
      {
        id: ORDER_LINE,
        itemId: ITEM,
        quantity: quantity(quantityValue),
        unitPrice: money('12.5'),
        taxRate: rate('0.13'),
      },
    ],
    actorId: ACTOR,
    now: new Date('2026-06-01T02:00:00.000Z'),
  };
  const created = SalesOrder.create(input);
  if (!created.ok) throw new Error(created.error.message);
  const submitted = created.value.submit({ actorId: ACTOR, now: new Date() });
  if (!submitted.ok) throw new Error(submitted.error.message);
  const approved = submitted.value.approve({ actorId: ACTOR, now: new Date() });
  if (!approved.ok) throw new Error(approved.error.message);
  return approved.value;
}

function deliveryInput(
  order: SalesOrder,
  qty: string,
  overrides: Partial<CreateDeliveryInput> = {},
): CreateDeliveryInput {
  return {
    id: '0193a8f2-7c31-7a2e-9f4d-000000000231',
    companyId: '0193a8f2-7c31-7a2e-9f4d-000000000202',
    docNo: 'DN-202606-0001',
    order,
    deliveryDate: '2026-06-05',
    note: null,
    lines: [
      {
        id: '0193a8f2-7c31-7a2e-9f4d-000000000232',
        salesOrderLineId: ORDER_LINE,
        quantity: quantity(qty),
      },
    ],
    actorId: ACTOR,
    now: new Date('2026-06-05T02:00:00.000Z'),
    ...overrides,
  };
}

function approvedDelivery(qty = '6'): Delivery {
  const created = Delivery.create(deliveryInput(approvedOrder(), qty));
  if (!created.ok) throw new Error(created.error.message);
  const submitted = created.value.submit({ actorId: ACTOR, now: new Date() });
  if (!submitted.ok) throw new Error(submitted.error.message);
  const approved = submitted.value.approve({ actorId: ACTOR, now: new Date() });
  if (!approved.ok) throw new Error(approved.error.message);
  return approved.value;
}

describe('delivery', () => {
  it('snapshots the order price at the moment of delivery', () => {
    const created = Delivery.create(deliveryInput(approvedOrder(), '6'));
    if (!created.ok) throw new Error(created.error.message);
    const props = created.value.snapshot;
    expect(props.status).toBe('draft');
    expect(props.netAmount.toStorageString()).toBe('75.000000');
    expect(props.taxAmount.toStorageString()).toBe('9.750000');
    expect(props.grossAmount.toStorageString()).toBe('84.750000');
    expect(props.lines[0]?.unitPrice.toStorageString()).toBe('12.500000');
    expect(props.costAmount).toBeNull();
  });

  it('refuses to deliver more than the order has outstanding', () => {
    const created = Delivery.create(deliveryInput(approvedOrder('10'), '11'));
    expect(created.ok).toBe(false);
    if (created.ok) return;
    expect(created.error.code).toBe('SALES.OVER_DELIVERY');
  });

  it('refuses to deliver against a draft order', () => {
    const order = approvedOrder();
    const draftOrder = SalesOrder.rehydrate({ ...order.snapshot, status: 'draft' });
    const created = Delivery.create(deliveryInput(draftOrder, '1'));
    expect(created.ok).toBe(false);
    if (created.ok) return;
    expect(created.error.code).toBe('SALES.ORDER_NOT_APPROVED');
  });

  it('refuses unknown and duplicate order lines', () => {
    const unknown = Delivery.create(
      deliveryInput(approvedOrder(), '1', {
        lines: [
          {
            id: '0193a8f2-7c31-7a2e-9f4d-000000000233',
            salesOrderLineId: '0193a8f2-7c31-7a2e-9f4d-000000000299',
            quantity: quantity('1'),
          },
        ],
      }),
    );
    expect(unknown.ok).toBe(false);
    if (unknown.ok) return;
    expect(unknown.error.code).toBe('SALES.ORDER_LINE_NOT_FOUND');

    const duplicate = Delivery.create(
      deliveryInput(approvedOrder(), '1', {
        lines: [
          {
            id: '0193a8f2-7c31-7a2e-9f4d-000000000233',
            salesOrderLineId: ORDER_LINE,
            quantity: quantity('1'),
          },
          {
            id: '0193a8f2-7c31-7a2e-9f4d-000000000234',
            salesOrderLineId: ORDER_LINE,
            quantity: quantity('1'),
          },
        ],
      }),
    );
    expect(duplicate.ok).toBe(false);
    if (duplicate.ok) return;
    expect(duplicate.error.code).toBe('SALES.DUPLICATE_ORDER_LINE');
  });

  it('posts with the issue cost the stock movement produced', () => {
    const delivery = approvedDelivery('6');
    const lineId = delivery.snapshot.lines[0]?.id ?? '';
    const posted = delivery.post([{ lineId, unitCost: money('10'), costAmount: money('60') }], {
      actorId: ACTOR,
      now: new Date(),
    });
    if (!posted.ok) throw new Error(posted.error.message);
    const props = posted.value.snapshot;
    expect(props.status).toBe('posted');
    expect(props.costAmount?.toStorageString()).toBe('60.000000');
    expect(props.lines[0]?.unitCost?.toStorageString()).toBe('10.000000');
    expect(props.lines[0]?.costAmount?.toStorageString()).toBe('60.000000');
    expect(props.postedBy).toBe(ACTOR);
  });

  it('refuses to post a draft delivery or one without every cost', () => {
    const draft = Delivery.create(deliveryInput(approvedOrder(), '6'));
    if (!draft.ok) throw new Error(draft.error.message);
    const early = draft.value.post([], { actorId: ACTOR, now: new Date() });
    expect(early.ok).toBe(false);
    if (early.ok) return;
    expect(early.error.code).toBe('SALES.DELIVERY_NOT_APPROVED');

    const missing = approvedDelivery('6').post([], { actorId: ACTOR, now: new Date() });
    expect(missing.ok).toBe(false);
    if (missing.ok) return;
    expect(missing.error.code).toBe('SALES.INVALID_LINE_COUNT');
  });

  it('books the cost of sales against inventory', () => {
    const lines = buildPostingLines({ type: 'salesShipment', cost: money('60') });
    if (!lines.ok) throw new Error(lines.error.message);
    const byKey = new Map(lines.value.map((line) => [line.accountKey, line]));
    expect(byKey.get('cogs.default')?.side).toBe('debit');
    expect(byKey.get('cogs.default')?.amount.toStorageString()).toBe('60.000000');
    expect(byKey.get('inventory.default')?.side).toBe('credit');
    expect(byKey.get('inventory.default')?.amount.toStorageString()).toBe('60.000000');
  });
});

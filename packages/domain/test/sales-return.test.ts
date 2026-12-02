import { Money, Quantity } from '@wistally/kernel';
import { describe, expect, it } from 'vitest';

import {
  type CreateDeliveryInput,
  type CreateSalesOrderInput,
  type CreateSalesReturnInput,
  Delivery,
  SalesOrder,
  SalesReturn,
  buildPostingLines,
  parseTaxRate,
} from '../src/index.js';

const CURRENCY = 'CNY';
const ACTOR = '0193a8f2-7c31-7a2e-9f4d-000000000405';
const ORDER_LINE = '0193a8f2-7c31-7a2e-9f4d-000000000421';
const DELIVERY_LINE = '0193a8f2-7c31-7a2e-9f4d-000000000432';
const ITEM = '0193a8f2-7c31-7a2e-9f4d-000000000411';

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
    id: '0193a8f2-7c31-7a2e-9f4d-000000000401',
    companyId: '0193a8f2-7c31-7a2e-9f4d-000000000402',
    docNo: 'SO-202606-0001',
    customerPartyId: '0193a8f2-7c31-7a2e-9f4d-000000000403',
    warehouseId: '0193a8f2-7c31-7a2e-9f4d-000000000404',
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

function deliveryInput(order: SalesOrder, qty: string): CreateDeliveryInput {
  return {
    id: '0193a8f2-7c31-7a2e-9f4d-000000000431',
    companyId: '0193a8f2-7c31-7a2e-9f4d-000000000402',
    docNo: 'DN-202606-0001',
    order,
    deliveryDate: '2026-06-05',
    note: null,
    lines: [{ id: DELIVERY_LINE, salesOrderLineId: ORDER_LINE, quantity: quantity(qty) }],
    actorId: ACTOR,
    now: new Date('2026-06-05T02:00:00.000Z'),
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

function postedDelivery(qty = '6'): Delivery {
  const delivery = approvedDelivery(qty);
  const posted = delivery.post(
    [{ lineId: DELIVERY_LINE, unitCost: money('10'), costAmount: money('60') }],
    { actorId: ACTOR, now: new Date() },
  );
  if (!posted.ok) throw new Error(posted.error.message);
  return posted.value;
}

function invoicedDelivery(qty = '6'): Delivery {
  const delivery = postedDelivery(qty);
  const invoiced = delivery.recordInvoice([{ lineId: DELIVERY_LINE, quantity: quantity(qty) }], {
    actorId: ACTOR,
    now: new Date(),
  });
  if (!invoiced.ok) throw new Error(invoiced.error.message);
  return invoiced.value;
}

function returnInput(
  delivery: Delivery,
  qty: string,
  overrides: Partial<CreateSalesReturnInput> = {},
): CreateSalesReturnInput {
  return {
    id: '0193a8f2-7c31-7a2e-9f4d-000000000441',
    companyId: '0193a8f2-7c31-7a2e-9f4d-000000000402',
    docNo: 'SR-202606-0001',
    delivery,
    returnDate: '2026-06-12',
    note: null,
    lines: [
      {
        id: '0193a8f2-7c31-7a2e-9f4d-000000000442',
        deliveryLineId: DELIVERY_LINE,
        quantity: quantity(qty),
      },
    ],
    actorId: ACTOR,
    now: new Date('2026-06-12T02:00:00.000Z'),
    ...overrides,
  };
}

describe('sales return', () => {
  it('prices the lines from the delivery and totals the return', () => {
    const created = SalesReturn.create(returnInput(invoicedDelivery(), '2'));
    if (!created.ok) throw new Error(created.error.message);
    const props = created.value.snapshot;
    expect(props.status).toBe('draft');
    expect(props.docNo).toBe('SR-202606-0001');
    expect(props.netAmount.toStorageString()).toBe('25.000000');
    expect(props.taxAmount.toStorageString()).toBe('3.250000');
    expect(props.grossAmount.toStorageString()).toBe('28.250000');
    expect(props.lines[0]?.unitPrice.toStorageString()).toBe('12.500000');
  });

  it('refuses to return against a delivery that has not posted', () => {
    const created = SalesReturn.create(returnInput(approvedDelivery(), '1'));
    expect(created.ok).toBe(false);
    if (created.ok) return;
    expect(created.error.code).toBe('SALES.DELIVERY_NOT_POSTED');
  });

  it('refuses to return more than was invoiced', () => {
    const created = SalesReturn.create(returnInput(invoicedDelivery(), '7'));
    expect(created.ok).toBe(false);
    if (created.ok) return;
    expect(created.error.code).toBe('SALES.OVER_RETURN');
  });

  it('refuses to return goods that were never invoiced', () => {
    const created = SalesReturn.create(returnInput(postedDelivery(), '1'));
    expect(created.ok).toBe(false);
    if (created.ok) return;
    expect(created.error.code).toBe('SALES.OVER_RETURN');
  });

  it('refuses a duplicate delivery line', () => {
    const created = SalesReturn.create(
      returnInput(invoicedDelivery(), '1', {
        lines: [
          {
            id: '0193a8f2-7c31-7a2e-9f4d-000000000442',
            deliveryLineId: DELIVERY_LINE,
            quantity: quantity('1'),
          },
          {
            id: '0193a8f2-7c31-7a2e-9f4d-000000000443',
            deliveryLineId: DELIVERY_LINE,
            quantity: quantity('1'),
          },
        ],
      }),
    );
    expect(created.ok).toBe(false);
    if (created.ok) return;
    expect(created.error.code).toBe('SALES.DUPLICATE_DELIVERY_LINE');
  });

  it('accumulates returned quantities and lets the second return take the rest', () => {
    const delivery = invoicedDelivery('6');
    const first = delivery.recordReturn([{ lineId: DELIVERY_LINE, quantity: quantity('4') }], {
      actorId: ACTOR,
      now: new Date(),
    });
    if (!first.ok) throw new Error(first.error.message);
    const line = first.value.snapshot.lines[0];
    if (!line) throw new Error('the delivery lost its line');
    expect(line.returnedQuantity.toStorageString()).toBe('4.000000');
    expect(first.value.outstandingToReturn(line).toStorageString()).toBe('2.000000');

    const rest = first.value.recordReturn([{ lineId: DELIVERY_LINE, quantity: quantity('2') }], {
      actorId: ACTOR,
      now: new Date(),
    });
    if (!rest.ok) throw new Error(rest.error.message);
    expect(rest.value.snapshot.lines[0]?.returnedQuantity.toStorageString()).toBe('6.000000');

    const over = rest.value.recordReturn([{ lineId: DELIVERY_LINE, quantity: quantity('1') }], {
      actorId: ACTOR,
      now: new Date(),
    });
    expect(over.ok).toBe(false);
    if (over.ok) return;
    expect(over.error.code).toBe('SALES.OVER_RETURN');
  });

  it('reverses revenue, output tax and the receivable, and brings the stock back', () => {
    const lines = buildPostingLines({
      type: 'salesReturn',
      net: money('25'),
      tax: money('3.25'),
      cost: money('20'),
    });
    if (!lines.ok) throw new Error(lines.error.message);
    const byKey = new Map(lines.value.map((line) => [line.accountKey, line]));
    expect(byKey.get('revenue.sales')?.side).toBe('debit');
    expect(byKey.get('revenue.sales')?.amount.toStorageString()).toBe('-25.000000');
    expect(byKey.get('vat.output')?.side).toBe('debit');
    expect(byKey.get('vat.output')?.amount.toStorageString()).toBe('-3.250000');
    expect(byKey.get('ar.trade')?.side).toBe('credit');
    expect(byKey.get('ar.trade')?.amount.toStorageString()).toBe('-28.250000');
    expect(byKey.get('inventory.default')?.side).toBe('debit');
    expect(byKey.get('inventory.default')?.amount.toStorageString()).toBe('20.000000');
    expect(byKey.get('cogs.default')?.side).toBe('credit');
    expect(byKey.get('cogs.default')?.amount.toStorageString()).toBe('20.000000');
  });
});

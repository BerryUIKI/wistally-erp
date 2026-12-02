import { Money, Quantity } from '@wistally/kernel';
import { describe, expect, it } from 'vitest';

import {
  type CreateDeliveryInput,
  type CreateSalesInvoiceInput,
  type CreateSalesOrderInput,
  Delivery,
  SalesInvoice,
  SalesOrder,
  buildPostingLines,
  parseTaxRate,
} from '../src/index.js';

const CURRENCY = 'CNY';
const ACTOR = '0193a8f2-7c31-7a2e-9f4d-000000000305';
const ORDER_LINE = '0193a8f2-7c31-7a2e-9f4d-000000000321';
const DELIVERY_LINE = '0193a8f2-7c31-7a2e-9f4d-000000000332';
const ITEM = '0193a8f2-7c31-7a2e-9f4d-000000000311';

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
    id: '0193a8f2-7c31-7a2e-9f4d-000000000301',
    companyId: '0193a8f2-7c31-7a2e-9f4d-000000000302',
    docNo: 'SO-202606-0001',
    customerPartyId: '0193a8f2-7c31-7a2e-9f4d-000000000303',
    warehouseId: '0193a8f2-7c31-7a2e-9f4d-000000000304',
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
    id: '0193a8f2-7c31-7a2e-9f4d-000000000331',
    companyId: '0193a8f2-7c31-7a2e-9f4d-000000000302',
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

function invoiceInput(
  delivery: Delivery,
  qty: string,
  overrides: Partial<CreateSalesInvoiceInput> = {},
): CreateSalesInvoiceInput {
  return {
    id: '0193a8f2-7c31-7a2e-9f4d-000000000341',
    companyId: '0193a8f2-7c31-7a2e-9f4d-000000000302',
    docNo: 'SI-202606-0001',
    delivery,
    invoiceDate: '2026-06-10',
    dueDate: '2026-07-10',
    note: null,
    lines: [
      {
        id: '0193a8f2-7c31-7a2e-9f4d-000000000342',
        deliveryLineId: DELIVERY_LINE,
        quantity: quantity(qty),
        unitPrice: money('12.5'),
        taxRate: rate('0.13'),
      },
    ],
    actorId: ACTOR,
    now: new Date('2026-06-10T02:00:00.000Z'),
    ...overrides,
  };
}

describe('sales invoice', () => {
  it('prices the lines and totals the invoice', () => {
    const created = SalesInvoice.create(invoiceInput(postedDelivery(), '6'));
    if (!created.ok) throw new Error(created.error.message);
    const props = created.value.snapshot;
    expect(props.status).toBe('draft');
    expect(props.docNo).toBe('SI-202606-0001');
    expect(props.netAmount.toStorageString()).toBe('75.000000');
    expect(props.taxAmount.toStorageString()).toBe('9.750000');
    expect(props.grossAmount.toStorageString()).toBe('84.750000');
    expect(props.dueDate).toBe('2026-07-10');
    expect(props.lines[0]?.unitPrice.toStorageString()).toBe('12.500000');
  });

  it('refuses to invoice a delivery that has not posted', () => {
    const created = SalesInvoice.create(invoiceInput(approvedDelivery(), '1'));
    expect(created.ok).toBe(false);
    if (created.ok) return;
    expect(created.error.code).toBe('SALES.DELIVERY_NOT_POSTED');
  });

  it('refuses to invoice more than was delivered', () => {
    const created = SalesInvoice.create(invoiceInput(postedDelivery(), '7'));
    expect(created.ok).toBe(false);
    if (created.ok) return;
    expect(created.error.code).toBe('SALES.OVER_INVOICE');
  });

  it('refuses a duplicate delivery line', () => {
    const created = SalesInvoice.create(
      invoiceInput(postedDelivery(), '1', {
        lines: [
          {
            id: '0193a8f2-7c31-7a2e-9f4d-000000000342',
            deliveryLineId: DELIVERY_LINE,
            quantity: quantity('1'),
            unitPrice: money('12.5'),
            taxRate: rate('0.13'),
          },
          {
            id: '0193a8f2-7c31-7a2e-9f4d-000000000343',
            deliveryLineId: DELIVERY_LINE,
            quantity: quantity('1'),
            unitPrice: money('12.5'),
            taxRate: rate('0.13'),
          },
        ],
      }),
    );
    expect(created.ok).toBe(false);
    if (created.ok) return;
    expect(created.error.code).toBe('SALES.DUPLICATE_DELIVERY_LINE');
  });

  it('refuses a due date before the invoice date', () => {
    const created = SalesInvoice.create(
      invoiceInput(postedDelivery(), '1', { dueDate: '2026-06-01' }),
    );
    expect(created.ok).toBe(false);
    if (created.ok) return;
    expect(created.error.code).toBe('SALES.INVALID_DUE_DATE');
  });

  it('accumulates invoiced quantities and refuses to over-invoice in total', () => {
    const delivery = postedDelivery('6');
    const first = delivery.recordInvoice([{ lineId: DELIVERY_LINE, quantity: quantity('4') }], {
      actorId: ACTOR,
      now: new Date(),
    });
    if (!first.ok) throw new Error(first.error.message);
    const line = first.value.snapshot.lines[0];
    if (!line) throw new Error('the delivery lost its line');
    expect(line.invoicedQuantity.toStorageString()).toBe('4.000000');
    expect(first.value.outstandingToInvoice(line).toStorageString()).toBe('2.000000');

    const over = first.value.recordInvoice([{ lineId: DELIVERY_LINE, quantity: quantity('3') }], {
      actorId: ACTOR,
      now: new Date(),
    });
    expect(over.ok).toBe(false);
    if (over.ok) return;
    expect(over.error.code).toBe('SALES.OVER_INVOICE');
  });

  it('books the receivable, the revenue and the output tax', () => {
    const lines = buildPostingLines({
      type: 'salesInvoice',
      net: money('75'),
      tax: money('9.75'),
    });
    if (!lines.ok) throw new Error(lines.error.message);
    const byKey = new Map(lines.value.map((line) => [line.accountKey, line]));
    expect(byKey.get('ar.trade')?.side).toBe('debit');
    expect(byKey.get('ar.trade')?.amount.toStorageString()).toBe('84.750000');
    expect(byKey.get('revenue.sales')?.side).toBe('credit');
    expect(byKey.get('revenue.sales')?.amount.toStorageString()).toBe('75.000000');
    expect(byKey.get('vat.output')?.side).toBe('credit');
    expect(byKey.get('vat.output')?.amount.toStorageString()).toBe('9.750000');
  });
});

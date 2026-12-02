import { Money, Quantity } from '@wistally/kernel';
import { describe, expect, it } from 'vitest';

import {
  type CreateDeliveryInput,
  type CreateSalesInvoiceInput,
  type CreateSalesOrderInput,
  Delivery,
  SalesInvoice,
  SalesOrder,
  parseTaxRate,
} from '../src/index.js';

const CURRENCY = 'CNY';
const ACTOR = '0193a8f2-7c31-7a2e-9f4d-000000000505';
const ORDER_LINE = '0193a8f2-7c31-7a2e-9f4d-000000000521';
const DELIVERY_LINE = '0193a8f2-7c31-7a2e-9f4d-000000000532';
const INVOICE_LINE = '0193a8f2-7c31-7a2e-9f4d-000000000542';
const ITEM = '0193a8f2-7c31-7a2e-9f4d-000000000511';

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

function approvedOrder(): SalesOrder {
  const input: CreateSalesOrderInput = {
    id: '0193a8f2-7c31-7a2e-9f4d-000000000501',
    companyId: '0193a8f2-7c31-7a2e-9f4d-000000000502',
    docNo: 'SO-202606-0009',
    customerPartyId: '0193a8f2-7c31-7a2e-9f4d-000000000503',
    warehouseId: '0193a8f2-7c31-7a2e-9f4d-000000000504',
    orderDate: '2026-06-01',
    expectedDate: null,
    note: null,
    currency: CURRENCY,
    lines: [
      {
        id: ORDER_LINE,
        itemId: ITEM,
        quantity: quantity('10'),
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

function approvedDelivery(): Delivery {
  const input: CreateDeliveryInput = {
    id: '0193a8f2-7c31-7a2e-9f4d-000000000531',
    companyId: '0193a8f2-7c31-7a2e-9f4d-000000000502',
    docNo: 'DN-202606-0009',
    order: approvedOrder(),
    deliveryDate: '2026-06-05',
    note: null,
    lines: [{ id: DELIVERY_LINE, salesOrderLineId: ORDER_LINE, quantity: quantity('6') }],
    actorId: ACTOR,
    now: new Date('2026-06-05T02:00:00.000Z'),
  };
  const created = Delivery.create(input);
  if (!created.ok) throw new Error(created.error.message);
  const submitted = created.value.submit({ actorId: ACTOR, now: new Date() });
  if (!submitted.ok) throw new Error(submitted.error.message);
  const approved = submitted.value.approve({ actorId: ACTOR, now: new Date() });
  if (!approved.ok) throw new Error(approved.error.message);
  return approved.value;
}

function postedDelivery(): Delivery {
  const posted = approvedDelivery().post(
    [{ lineId: DELIVERY_LINE, unitCost: money('10'), costAmount: money('60') }],
    { actorId: ACTOR, now: new Date() },
  );
  if (!posted.ok) throw new Error(posted.error.message);
  return posted.value;
}

function postedInvoice(): SalesInvoice {
  const input: CreateSalesInvoiceInput = {
    id: '0193a8f2-7c31-7a2e-9f4d-000000000541',
    companyId: '0193a8f2-7c31-7a2e-9f4d-000000000502',
    docNo: 'SI-202606-0009',
    delivery: postedDelivery(),
    invoiceDate: '2026-06-10',
    dueDate: '2026-07-10',
    note: null,
    lines: [
      {
        id: INVOICE_LINE,
        deliveryLineId: DELIVERY_LINE,
        quantity: quantity('6'),
        unitPrice: money('12.5'),
        taxRate: rate('0.13'),
      },
    ],
    actorId: ACTOR,
    now: new Date('2026-06-10T02:00:00.000Z'),
  };
  const created = SalesInvoice.create(input);
  if (!created.ok) throw new Error(created.error.message);
  const submitted = created.value.submit({ actorId: ACTOR, now: new Date() });
  if (!submitted.ok) throw new Error(submitted.error.message);
  const approved = submitted.value.approve({ actorId: ACTOR, now: new Date() });
  if (!approved.ok) throw new Error(approved.error.message);
  const posted = approved.value.post({ actorId: ACTOR, now: new Date() });
  if (!posted.ok) throw new Error(posted.error.message);
  return posted.value;
}

describe('sales document reversal', () => {
  it('opens a delivery reversal that copies the lines but carries no costs yet', () => {
    const original = postedDelivery();
    const reversal = Delivery.createReversal(original, {
      id: '0193a8f2-7c31-7a2e-9f4d-000000000533',
      docNo: 'DN-202606-0010',
      deliveryDate: '2026-06-20',
      note: null,
      lineIds: ['0193a8f2-7c31-7a2e-9f4d-000000000534'],
      actorId: ACTOR,
      now: new Date('2026-06-20T02:00:00.000Z'),
    });
    if (!reversal.ok) throw new Error(reversal.error.message);
    const props = reversal.value.snapshot;
    expect(props.status).toBe('draft');
    expect(props.reversalOfId).toBe(original.snapshot.id);
    expect(props.costAmount).toBeNull();
    expect(props.lines[0]?.quantity.toStorageString()).toBe('6.000000');
    expect(props.lines[0]?.unitCost).toBeNull();
    expect(props.lines[0]?.invoicedQuantity.isZero()).toBe(true);
    expect(props.lines[0]?.returnedQuantity.isZero()).toBe(true);
  });

  it('refuses to reverse a delivery that has not posted', () => {
    const reversal = Delivery.createReversal(approvedDelivery(), {
      id: '0193a8f2-7c31-7a2e-9f4d-000000000535',
      docNo: 'DN-202606-0011',
      deliveryDate: '2026-06-20',
      note: null,
      lineIds: ['0193a8f2-7c31-7a2e-9f4d-000000000536'],
      actorId: ACTOR,
      now: new Date(),
    });
    expect(reversal.ok).toBe(false);
    if (reversal.ok) return;
    expect(reversal.error.code).toBe('SALES.DELIVERY_NOT_POSTED');
  });

  it('refuses to reverse a reversing delivery', () => {
    const original = postedDelivery();
    const reversal = Delivery.createReversal(original, {
      id: '0193a8f2-7c31-7a2e-9f4d-000000000537',
      docNo: 'DN-202606-0012',
      deliveryDate: '2026-06-20',
      note: null,
      lineIds: ['0193a8f2-7c31-7a2e-9f4d-000000000538'],
      actorId: ACTOR,
      now: new Date(),
    });
    if (!reversal.ok) throw new Error(reversal.error.message);
    const submitted = reversal.value.submit({ actorId: ACTOR, now: new Date() });
    if (!submitted.ok) throw new Error(submitted.error.message);
    const approved = submitted.value.approve({ actorId: ACTOR, now: new Date() });
    if (!approved.ok) throw new Error(approved.error.message);
    const posted = approved.value.post(
      [
        {
          lineId: '0193a8f2-7c31-7a2e-9f4d-000000000538',
          unitCost: money('10'),
          costAmount: money('60'),
        },
      ],
      { actorId: ACTOR, now: new Date() },
    );
    if (!posted.ok) throw new Error(posted.error.message);

    const again = Delivery.createReversal(posted.value, {
      id: '0193a8f2-7c31-7a2e-9f4d-000000000539',
      docNo: 'DN-202606-0013',
      deliveryDate: '2026-06-21',
      note: null,
      lineIds: ['0193a8f2-7c31-7a2e-9f4d-000000000540'],
      actorId: ACTOR,
      now: new Date(),
    });
    expect(again.ok).toBe(false);
    if (again.ok) return;
    expect(again.error.code).toBe('SALES.REVERSAL_OF_REVERSAL');
  });

  it('opens an invoice reversal that copies the lines and the due date', () => {
    const original = postedInvoice();
    const reversal = SalesInvoice.createReversal(original, {
      id: '0193a8f2-7c31-7a2e-9f4d-000000000543',
      docNo: 'SI-202606-0010',
      invoiceDate: '2026-06-20',
      note: null,
      lineIds: ['0193a8f2-7c31-7a2e-9f4d-000000000544'],
      actorId: ACTOR,
      now: new Date('2026-06-20T02:00:00.000Z'),
    });
    if (!reversal.ok) throw new Error(reversal.error.message);
    const props = reversal.value.snapshot;
    expect(props.status).toBe('draft');
    expect(props.reversalOfId).toBe(original.snapshot.id);
    expect(props.dueDate).toBe('2026-07-10');
    expect(props.grossAmount.toStorageString()).toBe('84.750000');
    expect(props.lines[0]?.quantity.toStorageString()).toBe('6.000000');
  });

  it('refuses to reverse an invoice that has not posted', () => {
    const reversal = SalesInvoice.createReversal(
      SalesInvoice.rehydrate({ ...postedInvoice().snapshot, status: 'approved' }),
      {
        id: '0193a8f2-7c31-7a2e-9f4d-000000000545',
        docNo: 'SI-202606-0011',
        invoiceDate: '2026-06-20',
        note: null,
        lineIds: [INVOICE_LINE],
        actorId: ACTOR,
        now: new Date(),
      },
    );
    expect(reversal.ok).toBe(false);
    if (reversal.ok) return;
    expect(reversal.error.code).toBe('SALES.INVOICE_NOT_POSTED');
  });
});

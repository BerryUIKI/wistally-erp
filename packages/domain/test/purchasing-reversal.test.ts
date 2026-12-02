import { Money, Quantity } from '@wistally/kernel';
import { describe, expect, it } from 'vitest';

import {
  type CreateGoodsReceiptInput,
  type CreatePurchaseOrderInput,
  GoodsReceipt,
  InventoryBalance,
  PurchaseInvoice,
  PurchaseOrder,
  type PurchaseOrderLineInput,
  parseTaxRate,
} from '../src/index.js';

const CURRENCY = 'CNY';
const base = {
  companyId: '0193a8f2-7c31-7a2e-9f4d-000000000002',
  supplierPartyId: '0193a8f2-7c31-7a2e-9f4d-000000000003',
  warehouseId: '0193a8f2-7c31-7a2e-9f4d-000000000004',
  actorId: '0193a8f2-7c31-7a2e-9f4d-000000000005',
  currency: CURRENCY,
  orderDate: '2026-06-01',
  expectedDate: '2026-06-10',
  note: null,
};
const LINE_A = '0193a8f2-7c31-7a2e-9f4d-000000000021';
const ITEM_A = '0193a8f2-7c31-7a2e-9f4d-000000000011';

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

function postedReceipt(qty = '6'): GoodsReceipt {
  const line: PurchaseOrderLineInput = {
    id: LINE_A,
    itemId: ITEM_A,
    quantity: quantity('10'),
    unitPrice: money('12.5'),
    taxRate: rate('0.13'),
  };
  const orderInput: CreatePurchaseOrderInput = {
    ...base,
    id: '0193a8f2-7c31-7a2e-9f4d-000000000001',
    docNo: 'PO-202606-0001',
    lines: [line],
    now: new Date('2026-06-01T02:00:00.000Z'),
  };
  const order = PurchaseOrder.create(orderInput);
  if (!order.ok) throw new Error(order.error.message);
  const submitted = order.value.submit({ actorId: base.actorId, now: new Date() });
  if (!submitted.ok) throw new Error(submitted.error.message);
  const approved = submitted.value.approve({ actorId: base.actorId, now: new Date() });
  if (!approved.ok) throw new Error(approved.error.message);

  const receiptInput: CreateGoodsReceiptInput = {
    id: '0193a8f2-7c31-7a2e-9f4d-000000000031',
    companyId: base.companyId,
    docNo: 'GR-202606-0001',
    order: approved.value,
    receiptDate: '2026-06-05',
    note: null,
    lines: [
      {
        id: '0193a8f2-7c31-7a2e-9f4d-000000000032',
        purchaseOrderLineId: LINE_A,
        quantity: quantity(qty),
      },
    ],
    actorId: base.actorId,
    now: new Date('2026-06-05T02:00:00.000Z'),
  };
  const receipt = GoodsReceipt.create(receiptInput);
  if (!receipt.ok) throw new Error(receipt.error.message);
  const afterSubmit = receipt.value.submit({ actorId: base.actorId, now: new Date() });
  if (!afterSubmit.ok) throw new Error(afterSubmit.error.message);
  const afterApprove = afterSubmit.value.approve({ actorId: base.actorId, now: new Date() });
  if (!afterApprove.ok) throw new Error(afterApprove.error.message);
  const posted = afterApprove.value.post({ actorId: base.actorId, now: new Date() });
  if (!posted.ok) throw new Error(posted.error.message);
  return posted.value;
}

describe('goods receipt reversal', () => {
  it('opens a draft that copies the original and points back at it', () => {
    const receipt = postedReceipt();
    const reversal = GoodsReceipt.createReversal(receipt, {
      id: '0193a8f2-7c31-7a2e-9f4d-000000000061',
      docNo: 'GR-202612-0001',
      receiptDate: '2026-12-02',
      note: 'Wrong supplier delivery',
      lineIds: ['0193a8f2-7c31-7a2e-9f4d-000000000062'],
      actorId: base.actorId,
      now: new Date('2026-12-02T02:00:00.000Z'),
    });
    if (!reversal.ok) throw new Error(reversal.error.message);
    const props = reversal.value.snapshot;
    expect(props.status).toBe('draft');
    expect(props.reversalOfId).toBe(receipt.snapshot.id);
    expect(props.docNo).toBe('GR-202612-0001');
    expect(props.lines[0]?.quantity.toStorageString()).toBe('6.000000');
    expect(props.lines[0]?.unitPrice.toStorageString()).toBe('12.500000');
    expect(props.grossAmount.toStorageString()).toBe(
      receipt.snapshot.grossAmount.toStorageString(),
    );
  });

  it('refuses to reverse something that is not posted, or a reversal', () => {
    const receipt = postedReceipt();
    const reversal = GoodsReceipt.createReversal(receipt, {
      id: '0193a8f2-7c31-7a2e-9f4d-000000000063',
      docNo: 'GR-202612-0002',
      receiptDate: '2026-12-02',
      note: null,
      lineIds: ['0193a8f2-7c31-7a2e-9f4d-000000000064'],
      actorId: base.actorId,
      now: new Date(),
    });
    if (!reversal.ok) throw new Error(reversal.error.message);

    const twice = GoodsReceipt.createReversal(reversal.value, {
      id: '0193a8f2-7c31-7a2e-9f4d-000000000065',
      docNo: 'GR-202612-0003',
      receiptDate: '2026-12-03',
      note: null,
      lineIds: ['0193a8f2-7c31-7a2e-9f4d-000000000066'],
      actorId: base.actorId,
      now: new Date(),
    });
    expect(twice.ok).toBe(false);
    if (twice.ok) return;
    // The draft reversal is not posted, so that is what it complains about.
    expect(twice.error.code).toBe('PURCHASING.RECEIPT_NOT_POSTED');
  });

  it('marks the original reversed', () => {
    const receipt = postedReceipt();
    const marked = receipt.markReversed({ actorId: base.actorId, now: new Date() });
    if (!marked.ok) throw new Error(marked.error.message);
    expect(marked.value.snapshot.status).toBe('reversed');
  });
});

describe('releasing quantities', () => {
  it('gives invoiced quantity back to the receipt', () => {
    const receipt = postedReceipt();
    const lineId = receipt.snapshot.lines[0]?.id ?? '';
    const invoiced = receipt.recordInvoice([{ lineId, quantity: quantity('4') }], {
      actorId: base.actorId,
      now: new Date(),
    });
    if (!invoiced.ok) throw new Error(invoiced.error.message);

    const released = invoiced.value.releaseInvoice([{ lineId, quantity: quantity('4') }], {
      actorId: base.actorId,
      now: new Date(),
    });
    if (!released.ok) throw new Error(released.error.message);
    expect(released.value.snapshot.lines[0]?.invoicedQuantity.toStorageString()).toBe('0.000000');

    const tooMuch = released.value.releaseInvoice([{ lineId, quantity: quantity('1') }], {
      actorId: base.actorId,
      now: new Date(),
    });
    expect(tooMuch.ok).toBe(false);
    if (tooMuch.ok) return;
    expect(tooMuch.error.code).toBe('PURCHASING.INVOICED_BELOW_ZERO');
  });
});

describe('issue at a historical cost', () => {
  function balanceWithStock(): InventoryBalance {
    const opening = InventoryBalance.opening({
      id: '0193a8f2-7c31-7a2e-9f4d-000000000071',
      companyId: base.companyId,
      warehouseId: base.warehouseId,
      itemId: ITEM_A,
      currency: CURRENCY,
      actorId: base.actorId,
      now: new Date(),
    });
    const received = opening.apply({
      kind: 'receipt',
      quantity: quantity('10'),
      unitCost: money('5'),
      movementDate: '2026-06-01',
      sourceType: 'manual',
      sourceId: '0193a8f2-7c31-7a2e-9f4d-000000000072',
      sourceLineNo: 1,
      reason: null,
      transactionId: '0193a8f2-7c31-7a2e-9f4d-000000000073',
      actorId: base.actorId,
      now: new Date(),
    });
    if (!received.ok) throw new Error(received.error.message);
    return received.value.balance;
  }

  it('issues at the cost the reversal supplies, not at the average', () => {
    const balance = balanceWithStock();
    const issued = balance.apply({
      kind: 'issue',
      quantity: quantity('4'),
      costOverride: money('4'),
      movementDate: '2026-12-02',
      sourceType: 'purchase_receipt',
      sourceId: '0193a8f2-7c31-7a2e-9f4d-000000000074',
      sourceLineNo: 1,
      reason: 'Reversal',
      transactionId: '0193a8f2-7c31-7a2e-9f4d-000000000075',
      actorId: base.actorId,
      now: new Date(),
    });
    if (!issued.ok) throw new Error(issued.error.message);
    // 50 − (4 × 4) = 34, and the difference stays in the balance.
    expect(issued.value.transaction.snapshot.unitCost.toStorageString()).toBe('4.000000');
    expect(issued.value.balance.snapshot.totalValue.toStorageString()).toBe('34.000000');
  });

  it('clamps a value that would go negative and records what was written off', () => {
    const balance = balanceWithStock();
    const issued = balance.apply({
      kind: 'issue',
      quantity: quantity('10'),
      costOverride: money('9'),
      movementDate: '2026-12-02',
      sourceType: 'purchase_receipt',
      sourceId: '0193a8f2-7c31-7a2e-9f4d-000000000076',
      sourceLineNo: 1,
      reason: 'Reversal',
      transactionId: '0193a8f2-7c31-7a2e-9f4d-000000000077',
      actorId: base.actorId,
      now: new Date(),
    });
    if (!issued.ok) throw new Error(issued.error.message);
    expect(issued.value.balance.snapshot.totalValue.toStorageString()).toBe('0.000000');
    expect(issued.value.writtenOff.toStorageString()).toBe('40.000000');
  });

  it('refuses a cost override on a receipt', () => {
    const balance = balanceWithStock();
    const refused = balance.apply({
      kind: 'receipt',
      quantity: quantity('1'),
      unitCost: money('5'),
      costOverride: money('4'),
      movementDate: '2026-12-02',
      sourceType: 'manual',
      sourceId: '0193a8f2-7c31-7a2e-9f4d-000000000078',
      sourceLineNo: 1,
      reason: null,
      transactionId: '0193a8f2-7c31-7a2e-9f4d-000000000079',
      actorId: base.actorId,
      now: new Date(),
    });
    expect(refused.ok).toBe(false);
    if (refused.ok) return;
    expect(refused.error.code).toBe('INVENTORY.COST_OVERRIDE_NOT_ALLOWED');
  });
});

describe('invoice reversal', () => {
  function postedInvoice() {
    const receipt = postedReceipt();
    const created = PurchaseInvoice.create({
      id: '0193a8f2-7c31-7a2e-9f4d-000000000041',
      companyId: base.companyId,
      docNo: 'PI-202606-0001',
      receipt,
      invoiceDate: '2026-06-20',
      dueDate: '2026-07-20',
      note: null,
      lines: [
        {
          id: '0193a8f2-7c31-7a2e-9f4d-000000000042',
          goodsReceiptLineId: receipt.snapshot.lines[0]?.id ?? '',
          quantity: quantity('6'),
          unitPrice: money('13'),
          taxRate: rate('0.13'),
        },
      ],
      actorId: base.actorId,
      now: new Date(),
    });
    if (!created.ok) throw new Error(created.error.message);
    const submitted = created.value.submit({ actorId: base.actorId, now: new Date() });
    if (!submitted.ok) throw new Error(submitted.error.message);
    const approved = submitted.value.approve({ actorId: base.actorId, now: new Date() });
    if (!approved.ok) throw new Error(approved.error.message);
    const posted = approved.value.post({ actorId: base.actorId, now: new Date() });
    if (!posted.ok) throw new Error(posted.error.message);
    return posted.value;
  }

  it('opens a reversal that keeps the original amounts and points back', () => {
    const invoice = postedInvoice();
    const reversal = PurchaseInvoice.createReversal(invoice, {
      id: '0193a8f2-7c31-7a2e-9f4d-000000000081',
      docNo: 'PI-202612-0001',
      invoiceDate: '2026-12-02',
      note: null,
      lineIds: ['0193a8f2-7c31-7a2e-9f4d-000000000082'],
      actorId: base.actorId,
      now: new Date(),
    });
    if (!reversal.ok) throw new Error(reversal.error.message);
    const props = reversal.value.snapshot;
    expect(props.status).toBe('draft');
    expect(props.reversalOfId).toBe(invoice.snapshot.id);
    expect(props.grossAmount.toStorageString()).toBe(
      invoice.snapshot.grossAmount.toStorageString(),
    );
    expect(props.lines[0]?.accruedNetAmount.toStorageString()).toBe('75.000000');
  });
});

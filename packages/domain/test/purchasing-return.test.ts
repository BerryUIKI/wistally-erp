import { Money, Quantity } from '@wistally/kernel';
import { describe, expect, it } from 'vitest';

import {
  type CreateGoodsReceiptInput,
  type CreatePurchaseOrderInput,
  type CreatePurchaseReturnInput,
  GoodsReceipt,
  PurchaseOrder,
  type PurchaseOrderLineInput,
  PurchaseReturn,
  buildPostingLines,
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

function postedReceipt(): GoodsReceipt {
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
        quantity: quantity('6'),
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

function returnInput(
  receipt: GoodsReceipt,
  qty: string,
  overrides: Partial<CreatePurchaseReturnInput> = {},
): CreatePurchaseReturnInput {
  const receiptLine = receipt.snapshot.lines[0];
  if (!receiptLine) throw new Error('the receipt lost its line');
  return {
    id: '0193a8f2-7c31-7a2e-9f4d-000000000051',
    companyId: base.companyId,
    docNo: 'PR-202606-0001',
    receipt,
    returnDate: '2026-06-20',
    note: null,
    lines: [
      {
        id: '0193a8f2-7c31-7a2e-9f4d-000000000052',
        goodsReceiptLineId: receiptLine.id,
        quantity: quantity(qty),
      },
    ],
    actorId: base.actorId,
    now: new Date('2026-06-20T02:00:00.000Z'),
    ...overrides,
  };
}

describe('purchase return', () => {
  it('values the returned goods at the receipt price', () => {
    const receipt = postedReceipt();
    const created = PurchaseReturn.create(returnInput(receipt, '2'));
    if (!created.ok) throw new Error(created.error.message);
    const props = created.value.snapshot;
    expect(props.status).toBe('draft');
    expect(props.docNo).toBe('PR-202606-0001');
    expect(props.netAmount.toStorageString()).toBe('25.000000');
    expect(props.taxAmount.toStorageString()).toBe('3.250000');
    expect(props.grossAmount.toStorageString()).toBe('28.250000');
    expect(props.lines[0]?.unitPrice.toStorageString()).toBe('12.500000');
  });

  it('refuses more than the receipt can give back', () => {
    const receipt = postedReceipt();
    const created = PurchaseReturn.create(returnInput(receipt, '7'));
    expect(created.ok).toBe(false);
    if (created.ok) return;
    expect(created.error.code).toBe('PURCHASING.OVER_RETURN');
  });

  it('excludes invoiced quantities from what can go back', () => {
    const receipt = postedReceipt();
    const lineId = receipt.snapshot.lines[0]?.id ?? '';
    const invoiced = receipt.recordInvoice([{ lineId, quantity: quantity('5') }], {
      actorId: base.actorId,
      now: new Date(),
    });
    if (!invoiced.ok) throw new Error(invoiced.error.message);

    const tooMuch = PurchaseReturn.create(returnInput(invoiced.value, '2'));
    expect(tooMuch.ok).toBe(false);
    if (tooMuch.ok) return;
    expect(tooMuch.error.code).toBe('PURCHASING.OVER_RETURN');

    const fine = PurchaseReturn.create(returnInput(invoiced.value, '1'));
    expect(fine.ok).toBe(true);
  });

  it('accumulates returns on the receipt and refuses to over-return in total', () => {
    const receipt = postedReceipt();
    const lineId = receipt.snapshot.lines[0]?.id ?? '';
    const first = receipt.recordReturn([{ lineId, quantity: quantity('4') }], {
      actorId: base.actorId,
      now: new Date(),
    });
    if (!first.ok) throw new Error(first.error.message);
    const line = first.value.snapshot.lines[0];
    if (!line) throw new Error('the receipt lost its line');
    expect(line.returnedQuantity.toStorageString()).toBe('4.000000');
    expect(first.value.outstandingToReturn(line).toStorageString()).toBe('2.000000');

    const over = first.value.recordReturn([{ lineId, quantity: quantity('3') }], {
      actorId: base.actorId,
      now: new Date(),
    });
    expect(over.ok).toBe(false);
    if (over.ok) return;
    expect(over.error.code).toBe('PURCHASING.OVER_RETURN');

    const rest = first.value.recordReturn([{ lineId, quantity: quantity('2') }], {
      actorId: base.actorId,
      now: new Date(),
    });
    expect(rest.ok).toBe(true);
    if (!rest.ok) return;
    expect(rest.value.snapshot.lines[0]?.returnedQuantity.toStorageString()).toBe('6.000000');
  });

  it('reverses the receipt rule: GRNI and pending VAT out, inventory out', () => {
    const lines = buildPostingLines({
      type: 'purchaseReturn',
      net: money('25'),
      tax: money('3.25'),
    });
    if (!lines.ok) throw new Error(lines.error.message);
    const byKey = new Map(lines.value.map((line) => [line.accountKey, line]));
    expect(byKey.get('grni.default')?.side).toBe('debit');
    expect(byKey.get('grni.default')?.amount.toStorageString()).toBe('28.250000');
    expect(byKey.get('inventory.default')?.side).toBe('credit');
    expect(byKey.get('inventory.default')?.amount.toStorageString()).toBe('25.000000');
    expect(byKey.get('vat.input.pending')?.side).toBe('credit');
    expect(byKey.get('vat.input.pending')?.amount.toStorageString()).toBe('3.250000');
  });
});

import { Money, Quantity } from '@wistally/kernel';
import { describe, expect, it } from 'vitest';

import {
  type CreateGoodsReceiptInput,
  type CreatePurchaseInvoiceInput,
  type CreatePurchaseOrderInput,
  GoodsReceipt,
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

const ITEM_A = '0193a8f2-7c31-7a2e-9f4d-000000000011';
const LINE_A = '0193a8f2-7c31-7a2e-9f4d-000000000021';

function money(value: string): Money {
  return Money.fromString(value, CURRENCY);
}

function quantity(value: string): Quantity {
  return Quantity.fromString(value);
}

function rate(value: string): Quantity {
  const parsed = parseTaxRate(value);
  if (!parsed.ok) {
    throw new Error(parsed.error.message);
  }
  return parsed.value;
}

function line(overrides: Partial<PurchaseOrderLineInput> = {}): PurchaseOrderLineInput {
  return {
    id: LINE_A,
    itemId: ITEM_A,
    quantity: quantity('10'),
    unitPrice: money('12.345678'),
    taxRate: rate('0.13'),
    ...overrides,
  };
}

function orderInput(overrides: Partial<CreatePurchaseOrderInput> = {}): CreatePurchaseOrderInput {
  return {
    ...base,
    id: '0193a8f2-7c31-7a2e-9f4d-000000000001',
    docNo: 'PO-202606-0001',
    lines: [line()],
    now: new Date('2026-06-01T02:00:00.000Z'),
    ...overrides,
  };
}

function postedReceipt(overrides: Partial<CreateGoodsReceiptInput> = {}): GoodsReceipt {
  const created = PurchaseOrder.create(orderInput());
  if (!created.ok) throw new Error(created.error.message);
  const submitted = created.value.submit({ actorId: base.actorId, now: new Date() });
  if (!submitted.ok) throw new Error(submitted.error.message);
  const approved = submitted.value.approve({ actorId: base.actorId, now: new Date() });
  if (!approved.ok) throw new Error(approved.error.message);

  const input: CreateGoodsReceiptInput = {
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
    ...overrides,
  };
  const receipt = GoodsReceipt.create(input);
  if (!receipt.ok) throw new Error(receipt.error.message);
  const afterSubmit = receipt.value.submit({ actorId: base.actorId, now: new Date() });
  if (!afterSubmit.ok) throw new Error(afterSubmit.error.message);
  const afterApprove = afterSubmit.value.approve({ actorId: base.actorId, now: new Date() });
  if (!afterApprove.ok) throw new Error(afterApprove.error.message);
  const posted = afterApprove.value.post({ actorId: base.actorId, now: new Date() });
  if (!posted.ok) throw new Error(posted.error.message);
  return posted.value;
}

function invoiceInput(
  receipt: GoodsReceipt,
  overrides: Partial<CreatePurchaseInvoiceInput> = {},
): CreatePurchaseInvoiceInput {
  const receiptLine = receipt.snapshot.lines[0];
  if (!receiptLine) throw new Error('the receipt lost its line');
  return {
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
        goodsReceiptLineId: receiptLine.id,
        quantity: quantity('4'),
        unitPrice: money('12.345678'),
        taxRate: rate('0.13'),
      },
    ],
    actorId: base.actorId,
    now: new Date('2026-06-20T02:00:00.000Z'),
    ...overrides,
  };
}

describe('purchase invoice', () => {
  it('prices the lines at the invoice price and records the accrual it clears', () => {
    const receipt = postedReceipt();
    const created = PurchaseInvoice.create(invoiceInput(receipt));
    if (!created.ok) throw new Error(created.error.message);
    const invoice = created.value.snapshot;

    expect(invoice.status).toBe('draft');
    expect(invoice.grossAmount.toStorageString()).toBe('55.802465');
    expect(invoice.lines[0]?.netAmount.toStorageString()).toBe('49.382712');
    expect(invoice.lines[0]?.accruedNetAmount.toStorageString()).toBe('49.382712');
    expect(invoice.lines[0]?.accruedTaxAmount.toStorageString()).toBe('6.419753');
    expect(invoice.lines[0]?.purchaseOrderLineId).toBe(LINE_A);
  });

  it('keeps the accrual at the receipt price when the invoice price differs', () => {
    const receipt = postedReceipt();
    const created = PurchaseInvoice.create(
      invoiceInput(receipt, {
        lines: [
          {
            id: '0193a8f2-7c31-7a2e-9f4d-000000000043',
            goodsReceiptLineId: receipt.snapshot.lines[0]?.id ?? '',
            quantity: quantity('4'),
            unitPrice: money('13'),
            taxRate: rate('0.13'),
          },
        ],
      }),
    );
    if (!created.ok) throw new Error(created.error.message);
    const invoice = created.value;

    expect(invoice.snapshot.netAmount.toStorageString()).toBe('52.000000');
    expect(invoice.snapshot.taxAmount.toStorageString()).toBe('6.760000');
    expect(invoice.snapshot.grossAmount.toStorageString()).toBe('58.760000');
    const accrued = invoice.accruedTotals();
    expect(accrued.net.toStorageString()).toBe('49.382712');
    expect(accrued.tax.toStorageString()).toBe('6.419753');
  });

  it('refuses to invoice more than the receipt holds', () => {
    const receipt = postedReceipt();
    const created = PurchaseInvoice.create(
      invoiceInput(receipt, {
        lines: [
          {
            id: '0193a8f2-7c31-7a2e-9f4d-000000000044',
            goodsReceiptLineId: receipt.snapshot.lines[0]?.id ?? '',
            quantity: quantity('7'),
            unitPrice: money('12.345678'),
            taxRate: rate('0.13'),
          },
        ],
      }),
    );
    expect(created.ok).toBe(false);
    if (created.ok) return;
    expect(created.error.code).toBe('PURCHASING.OVER_INVOICE');
  });

  it('refuses a receipt line that is not on the receipt', () => {
    const receipt = postedReceipt();
    const created = PurchaseInvoice.create(
      invoiceInput(receipt, {
        lines: [
          {
            id: '0193a8f2-7c31-7a2e-9f4d-000000000045',
            goodsReceiptLineId: '0193a8f2-7c31-7a2e-9f4d-000000000099',
            quantity: quantity('1'),
            unitPrice: money('12.345678'),
            taxRate: rate('0.13'),
          },
        ],
      }),
    );
    expect(created.ok).toBe(false);
    if (created.ok) return;
    expect(created.error.code).toBe('PURCHASING.RECEIPT_LINE_NOT_FOUND');
  });

  it('refuses a due date before the invoice date', () => {
    const receipt = postedReceipt();
    const created = PurchaseInvoice.create(
      invoiceInput(receipt, { invoiceDate: '2026-06-20', dueDate: '2026-06-19' }),
    );
    expect(created.ok).toBe(false);
    if (created.ok) return;
    expect(created.error.code).toBe('PURCHASING.INVALID_DUE_DATE');
  });

  it('records how much was already invoiced once the receipt is charged again', () => {
    const receipt = postedReceipt();
    const first = receipt.recordInvoice(
      [{ lineId: receipt.snapshot.lines[0]?.id ?? '', quantity: quantity('4') }],
      { actorId: base.actorId, now: new Date() },
    );
    if (!first.ok) throw new Error(first.error.message);
    const lineAfter = first.value.snapshot.lines[0];
    if (!lineAfter) throw new Error('the receipt lost its line');
    expect(lineAfter.invoicedQuantity.toStorageString()).toBe('4.000000');
    expect(first.value.outstandingToInvoice(lineAfter).toStorageString()).toBe('2.000000');

    const over = first.value.recordInvoice([{ lineId: lineAfter.id, quantity: quantity('3') }], {
      actorId: base.actorId,
      now: new Date(),
    });
    expect(over.ok).toBe(false);
    if (over.ok) return;
    expect(over.error.code).toBe('PURCHASING.OVER_INVOICE');
  });

  it('walks the state machine and stamps the posting', () => {
    const receipt = postedReceipt();
    const created = PurchaseInvoice.create(invoiceInput(receipt));
    if (!created.ok) throw new Error(created.error.message);

    const tooEarly = created.value.post({ actorId: base.actorId, now: new Date() });
    expect(tooEarly.ok).toBe(false);

    const submitted = created.value.submit({ actorId: base.actorId, now: new Date() });
    if (!submitted.ok) throw new Error(submitted.error.message);
    const approved = submitted.value.approve({ actorId: base.actorId, now: new Date() });
    if (!approved.ok) throw new Error(approved.error.message);
    const posted = approved.value.post({
      actorId: base.actorId,
      now: new Date('2026-06-20T04:00:00.000Z'),
    });
    if (!posted.ok) throw new Error(posted.error.message);

    expect(posted.value.snapshot.status).toBe('posted');
    expect(posted.value.snapshot.postedBy).toBe(base.actorId);
  });
});

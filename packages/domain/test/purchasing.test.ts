import { Money, Quantity } from '@wistally/kernel';
import { describe, expect, it } from 'vitest';

import {
  type CreatePurchaseOrderInput,
  GoodsReceipt,
  PurchaseOrder,
  type PurchaseOrderLineInput,
  canTransition,
  lineAmounts,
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
const ITEM_B = '0193a8f2-7c31-7a2e-9f4d-000000000012';
const LINE_A = '0193a8f2-7c31-7a2e-9f4d-000000000021';
const LINE_B = '0193a8f2-7c31-7a2e-9f4d-000000000022';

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

function createdOrder(overrides: Partial<CreatePurchaseOrderInput> = {}): PurchaseOrder {
  const created = PurchaseOrder.create(orderInput(overrides));
  if (!created.ok) {
    throw new Error(`order should be created: ${created.error.message}`);
  }
  return created.value;
}

function approvedOrder(overrides: Partial<CreatePurchaseOrderInput> = {}): PurchaseOrder {
  const submitted = createdOrder(overrides).submit({
    actorId: base.actorId,
    now: new Date('2026-06-01T03:00:00.000Z'),
  });
  if (!submitted.ok) {
    throw new Error(submitted.error.message);
  }
  const approved = submitted.value.approve({
    actorId: base.actorId,
    now: new Date('2026-06-01T04:00:00.000Z'),
  });
  if (!approved.ok) {
    throw new Error(approved.error.message);
  }
  return approved.value;
}

describe('line amounts', () => {
  it('rounds the net once at six decimals', () => {
    const amounts = lineAmounts(quantity('3'), money('0.333333'), rate('0'));
    expect(amounts.ok).toBe(true);
    if (!amounts.ok) return;
    expect(amounts.value.net.toStorageString()).toBe('0.999999');
  });

  it('rounds tax half to even, like every other money operation', () => {
    // 0.000001 × 0.5 = 0.0000005, which goes down to the even digit.
    const down = lineAmounts(quantity('1'), money('0.000001'), rate('0.5'));
    // 0.000003 × 0.5 = 0.0000015, which goes up to the even digit.
    const up = lineAmounts(quantity('1'), money('0.000003'), rate('0.5'));
    expect(down.ok && down.value.tax.toStorageString()).toBe('0.000000');
    expect(up.ok && up.value.tax.toStorageString()).toBe('0.000002');
  });

  it('prices qty × unit price and adds tax on top', () => {
    const amounts = lineAmounts(quantity('10'), money('12.345678'), rate('0.13'));
    expect(amounts.ok).toBe(true);
    if (!amounts.ok) return;
    expect(amounts.value.net.toStorageString()).toBe('123.456780');
    expect(amounts.value.tax.toStorageString()).toBe('16.049381');
    expect(amounts.value.gross.toStorageString()).toBe('139.506161');
  });

  it('keeps the gross equal to the sum of net and tax', () => {
    const amounts = lineAmounts(quantity('7.123456'), money('9.876543'), rate('0.06'));
    if (!amounts.ok) throw new Error(amounts.error.message);
    expect(amounts.value.gross.toStorageString()).toBe(
      amounts.value.net.add(amounts.value.tax).toStorageString(),
    );
  });

  it('refuses a zero quantity, a negative price and a rate above one', () => {
    expect(lineAmounts(quantity('0'), money('1'), rate('0')).ok).toBe(false);
    expect(lineAmounts(quantity('1'), money('-0.01'), rate('0')).ok).toBe(false);
    expect(parseTaxRate('1.5').ok).toBe(false);
    expect(parseTaxRate('-0.13').ok).toBe(false);
    expect(parseTaxRate('not a rate').ok).toBe(false);
  });
});

describe('purchase order', () => {
  it('is a draft with the totals its lines add up to', () => {
    const order = createdOrder({
      lines: [
        line(),
        line({ id: LINE_B, itemId: ITEM_B, quantity: quantity('2'), unitPrice: money('5') }),
      ],
    }).snapshot;
    expect(order.status).toBe('draft');
    expect(order.netAmount.toStorageString()).toBe('133.456780');
    expect(order.taxAmount.toStorageString()).toBe('17.349381');
    expect(order.grossAmount.toStorageString()).toBe('150.806161');
    expect(order.lines.map((entry) => entry.lineNo)).toEqual([1, 2]);
    expect(order.lines.every((entry) => entry.receivedQuantity.isZero())).toBe(true);
  });

  it('rejects an item that appears twice', () => {
    const created = PurchaseOrder.create(orderInput({ lines: [line(), line({ id: LINE_B })] }));
    expect(created.ok).toBe(false);
    if (created.ok) return;
    expect(created.error.code).toBe('PURCHASING.DUPLICATE_ITEM');
  });

  it('rejects an expected date before the order date', () => {
    const created = PurchaseOrder.create(orderInput({ expectedDate: '2026-05-31' }));
    expect(created.ok).toBe(false);
    if (created.ok) return;
    expect(created.error.code).toBe('PURCHASING.INVALID_EXPECTED_DATE');
  });

  it('can only be edited while it is a draft', () => {
    const order = approvedOrder();
    const edited = order.updateDraft({
      supplierPartyId: base.supplierPartyId,
      warehouseId: base.warehouseId,
      orderDate: base.orderDate,
      expectedDate: null,
      note: null,
      lines: [line()],
      actorId: base.actorId,
      now: new Date('2026-06-01T05:00:00.000Z'),
    });
    expect(edited.ok).toBe(false);
    if (edited.ok) return;
    expect(edited.error.code).toBe('PURCHASING.ORDER_NOT_DRAFT');
  });

  it('walks draft → submitted → approved and bumps the version each time', () => {
    const order = createdOrder();
    const submitted = order.submit({
      actorId: base.actorId,
      now: new Date('2026-06-01T03:00:00.000Z'),
    });
    if (!submitted.ok) throw new Error(submitted.error.message);
    expect(submitted.value.snapshot.status).toBe('submitted');
    expect(submitted.value.snapshot.version).toBe(2);

    const approved = submitted.value.approve({
      actorId: base.actorId,
      now: new Date('2026-06-01T04:00:00.000Z'),
    });
    if (!approved.ok) throw new Error(approved.error.message);
    expect(approved.value.snapshot.status).toBe('approved');
    expect(approved.value.snapshot.approvedBy).toBe(base.actorId);
  });

  it('refuses to skip the approval step', () => {
    const approved = createdOrder().approve({
      actorId: base.actorId,
      now: new Date('2026-06-01T04:00:00.000Z'),
    });
    expect(approved.ok).toBe(false);
    if (approved.ok) return;
    expect(approved.error.code).toBe('PURCHASING.INVALID_STATE');
  });

  it('can be cancelled from an approved state and not from a posted one', () => {
    expect(canTransition('approved', 'cancelled')).toBe(true);
    expect(canTransition('posted', 'cancelled')).toBe(false);
    expect(canTransition('cancelled', 'submitted')).toBe(false);
  });

  it('accumulates received quantities and refuses to over-receive', () => {
    const order = approvedOrder();
    const first = order.recordReceipt([{ lineId: LINE_A, quantity: quantity('8') }], {
      actorId: base.actorId,
      now: new Date('2026-06-02T02:00:00.000Z'),
    });
    if (!first.ok) throw new Error(first.error.message);
    const received = first.value.snapshot.lines[0];
    if (!received) throw new Error('the order lost its line');
    expect(received.receivedQuantity.toStorageString()).toBe('8.000000');
    expect(first.value.remainingQuantity(received).toStorageString()).toBe('2.000000');

    const second = first.value.recordReceipt([{ lineId: LINE_A, quantity: quantity('3') }], {
      actorId: base.actorId,
      now: new Date('2026-06-03T02:00:00.000Z'),
    });
    expect(second.ok).toBe(false);
    if (second.ok) return;
    expect(second.error.code).toBe('PURCHASING.OVER_RECEIPT');
  });
});

describe('goods receipt', () => {
  function receiptInput(order: PurchaseOrder, qty = '4') {
    return {
      id: '0193a8f2-7c31-7a2e-9f4d-000000000031',
      companyId: base.companyId,
      docNo: 'GR-202606-0001',
      order,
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
  }

  it('snapshots the order price and takes the supplier, warehouse and currency from it', () => {
    const order = approvedOrder();
    const created = GoodsReceipt.create(receiptInput(order));
    if (!created.ok) throw new Error(created.error.message);
    const receipt = created.value.snapshot;
    expect(receipt.status).toBe('draft');
    expect(receipt.supplierPartyId).toBe(base.supplierPartyId);
    expect(receipt.warehouseId).toBe(base.warehouseId);
    expect(receipt.currency).toBe(CURRENCY);
    expect(receipt.lines[0]?.unitPrice.toStorageString()).toBe('12.345678');
    expect(receipt.netAmount.toStorageString()).toBe('49.382712');
    expect(receipt.taxAmount.toStorageString()).toBe('6.419753');
    expect(receipt.grossAmount.toStorageString()).toBe('55.802465');
  });

  it('refuses an order that is not approved', () => {
    const created = GoodsReceipt.create(receiptInput(createdOrder()));
    expect(created.ok).toBe(false);
    if (created.ok) return;
    expect(created.error.code).toBe('PURCHASING.ORDER_NOT_APPROVED');
  });

  it('refuses a quantity beyond what is still outstanding', () => {
    const created = GoodsReceipt.create(receiptInput(approvedOrder(), '11'));
    expect(created.ok).toBe(false);
    if (created.ok) return;
    expect(created.error.code).toBe('PURCHASING.OVER_RECEIPT');
  });

  it('refuses two lines for the same order line', () => {
    const order = approvedOrder();
    const input = receiptInput(order);
    const created = GoodsReceipt.create({
      ...input,
      lines: [
        {
          id: '0193a8f2-7c31-7a2e-9f4d-000000000033',
          purchaseOrderLineId: LINE_A,
          quantity: quantity('1'),
        },
        {
          id: '0193a8f2-7c31-7a2e-9f4d-000000000034',
          purchaseOrderLineId: LINE_A,
          quantity: quantity('1'),
        },
      ],
    });
    expect(created.ok).toBe(false);
    if (created.ok) return;
    expect(created.error.code).toBe('PURCHASING.DUPLICATE_ORDER_LINE');
  });

  it('refuses a line that is not on the order', () => {
    const order = approvedOrder();
    const input = receiptInput(order);
    const created = GoodsReceipt.create({
      ...input,
      lines: [
        {
          id: '0193a8f2-7c31-7a2e-9f4d-000000000034',
          purchaseOrderLineId: LINE_B,
          quantity: quantity('1'),
        },
      ],
    });
    expect(created.ok).toBe(false);
    if (created.ok) return;
    expect(created.error.code).toBe('PURCHASING.ORDER_LINE_NOT_FOUND');
  });

  it('posts only from approved, and records who posted it', () => {
    const created = GoodsReceipt.create(receiptInput(approvedOrder()));
    if (!created.ok) throw new Error(created.error.message);

    const tooEarly = created.value.post({ actorId: base.actorId, now: new Date() });
    expect(tooEarly.ok).toBe(false);

    const submitted = created.value.submit({
      actorId: base.actorId,
      now: new Date('2026-06-05T03:00:00.000Z'),
    });
    if (!submitted.ok) throw new Error(submitted.error.message);

    const approved = submitted.value.approve({
      actorId: base.actorId,
      now: new Date('2026-06-05T03:30:00.000Z'),
    });
    if (!approved.ok) throw new Error(approved.error.message);

    const posted = approved.value.post({
      actorId: base.actorId,
      now: new Date('2026-06-05T04:00:00.000Z'),
    });
    if (!posted.ok) throw new Error(posted.error.message);
    expect(posted.value.snapshot.status).toBe('posted');
    expect(posted.value.snapshot.postedAt).toEqual(new Date('2026-06-05T04:00:00.000Z'));
    expect(posted.value.snapshot.postedBy).toBe(base.actorId);
  });
});

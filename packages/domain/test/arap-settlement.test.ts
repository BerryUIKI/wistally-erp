import { Money } from '@wistally/kernel';
import { describe, expect, it } from 'vitest';

import {
  type CreatePaymentInput,
  type CreateReceiptInput,
  OpenItem,
  Payment,
  Receipt,
  buildPostingLines,
} from '../src/index.js';

const CURRENCY = 'CNY';
const COMPANY = '0193a8f2-7c31-7a2e-9f4d-000000000601';
const CUSTOMER = '0193a8f2-7c31-7a2e-9f4d-000000000602';
const SUPPLIER = '0193a8f2-7c31-7a2e-9f4d-000000000603';
const ACTOR = '0193a8f2-7c31-7a2e-9f4d-000000000604';
const NOW = new Date('2026-12-05T02:00:00.000Z');

function money(value: string): Money {
  return Money.fromString(value, CURRENCY);
}

function receiptInput(overrides: Partial<CreateReceiptInput> = {}): CreateReceiptInput {
  return {
    id: '0193a8f2-7c31-7a2e-9f4d-000000000611',
    companyId: COMPANY,
    docNo: 'RC-202612-0001',
    customerPartyId: CUSTOMER,
    receiptDate: '2026-12-05',
    method: 'bank',
    amount: money('84.75'),
    reference: 'BANK-0001',
    note: null,
    actorId: ACTOR,
    now: NOW,
    ...overrides,
  };
}

function postedReceipt(): Receipt {
  const created = Receipt.create(receiptInput());
  if (!created.ok) throw new Error(created.error.message);
  const submitted = created.value.submit({ actorId: ACTOR, now: NOW });
  if (!submitted.ok) throw new Error(submitted.error.message);
  const approved = submitted.value.approve({ actorId: ACTOR, now: NOW });
  if (!approved.ok) throw new Error(approved.error.message);
  const posted = approved.value.post({ actorId: ACTOR, now: NOW });
  if (!posted.ok) throw new Error(posted.error.message);
  return posted.value;
}

function paymentInput(overrides: Partial<CreatePaymentInput> = {}): CreatePaymentInput {
  return {
    id: '0193a8f2-7c31-7a2e-9f4d-000000000621',
    companyId: COMPANY,
    docNo: 'PY-202612-0001',
    supplierPartyId: SUPPLIER,
    paymentDate: '2026-12-06',
    method: 'bank',
    amount: money('120'),
    reference: null,
    note: null,
    actorId: ACTOR,
    now: NOW,
    ...overrides,
  };
}

function openItem(total = '84.75'): OpenItem {
  const created = OpenItem.create({
    id: '0193a8f2-7c31-7a2e-9f4d-000000000631',
    companyId: COMPANY,
    partyId: CUSTOMER,
    type: 'receivable',
    sourceType: 'sales_invoice',
    sourceId: '0193a8f2-7c31-7a2e-9f4d-000000000632',
    sourceNo: 'SI-202612-0001',
    docDate: '2026-12-01',
    dueDate: '2026-12-31',
    currency: CURRENCY,
    totalAmount: money(total),
    actorId: ACTOR,
    now: NOW,
  });
  if (!created.ok) throw new Error(created.error.message);
  return created.value;
}

describe('cash documents', () => {
  it('creates a draft receipt and posts it through the state machine', () => {
    const created = Receipt.create(receiptInput());
    if (!created.ok) throw new Error(created.error.message);
    expect(created.value.snapshot.status).toBe('draft');
    expect(created.value.snapshot.amount.toStorageString()).toBe('84.750000');
    expect(created.value.snapshot.reference).toBe('BANK-0001');

    const posted = postedReceipt();
    expect(posted.snapshot.status).toBe('posted');
    expect(posted.snapshot.postedAt).toEqual(NOW);
    expect(posted.snapshot.version).toBe(4);
  });

  it('refuses a zero amount, a bad date or an unknown method', () => {
    const zero = Receipt.create(receiptInput({ amount: money('0') }));
    expect(zero.ok).toBe(false);
    if (!zero.ok) expect(zero.error.code).toBe('ARAP.INVALID_AMOUNT');

    const badDate = Receipt.create(receiptInput({ receiptDate: '2026-02-30' }));
    expect(badDate.ok).toBe(false);
    if (!badDate.ok) expect(badDate.error.code).toBe('ARAP.INVALID_DATE');

    const badMethod = Receipt.create(receiptInput({ method: 'cheque' }));
    expect(badMethod.ok).toBe(false);
    if (!badMethod.ok) expect(badMethod.error.code).toBe('ARAP.INVALID_METHOD');
  });

  it('opens a reversal that copies the customer, amount and method', () => {
    const original = postedReceipt();
    const reversal = Receipt.createReversal(original, {
      id: '0193a8f2-7c31-7a2e-9f4d-000000000641',
      docNo: 'RC-202612-0002',
      receiptDate: '2026-12-20',
      note: null,
      actorId: ACTOR,
      now: NOW,
    });
    if (!reversal.ok) throw new Error(reversal.error.message);
    const props = reversal.value.snapshot;
    expect(props.status).toBe('draft');
    expect(props.reversalOfId).toBe(original.snapshot.id);
    expect(props.customerPartyId).toBe(CUSTOMER);
    expect(props.amount.toStorageString()).toBe('84.750000');
    expect(props.method).toBe('bank');
  });

  it('refuses to reverse a draft, and refuses to reverse a reversal', () => {
    const draft = Receipt.create(receiptInput());
    if (!draft.ok) throw new Error(draft.error.message);
    const tooEarly = Receipt.createReversal(draft.value, {
      id: '0193a8f2-7c31-7a2e-9f4d-000000000642',
      docNo: 'RC-202612-0003',
      receiptDate: '2026-12-20',
      note: null,
      actorId: ACTOR,
      now: NOW,
    });
    expect(tooEarly.ok).toBe(false);
    if (!tooEarly.ok) expect(tooEarly.error.code).toBe('ARAP.RECEIPT_NOT_POSTED');

    const original = postedReceipt();
    const created = Receipt.createReversal(original, {
      id: '0193a8f2-7c31-7a2e-9f4d-000000000643',
      docNo: 'RC-202612-0004',
      receiptDate: '2026-12-20',
      note: null,
      actorId: ACTOR,
      now: NOW,
    });
    if (!created.ok) throw new Error(created.error.message);
    const submitted = created.value.submit({ actorId: ACTOR, now: NOW });
    if (!submitted.ok) throw new Error(submitted.error.message);
    const approved = submitted.value.approve({ actorId: ACTOR, now: NOW });
    if (!approved.ok) throw new Error(approved.error.message);
    const posted = approved.value.post({ actorId: ACTOR, now: NOW });
    if (!posted.ok) throw new Error(posted.error.message);

    const again = Receipt.createReversal(posted.value, {
      id: '0193a8f2-7c31-7a2e-9f4d-000000000644',
      docNo: 'RC-202612-0005',
      receiptDate: '2026-12-21',
      note: null,
      actorId: ACTOR,
      now: NOW,
    });
    expect(again.ok).toBe(false);
    if (!again.ok) expect(again.error.code).toBe('ARAP.REVERSAL_OF_REVERSAL');
  });

  it('creates and posts a supplier payment', () => {
    const created = Payment.create(paymentInput());
    if (!created.ok) throw new Error(created.error.message);
    const submitted = created.value.submit({ actorId: ACTOR, now: NOW });
    if (!submitted.ok) throw new Error(submitted.error.message);
    const approved = submitted.value.approve({ actorId: ACTOR, now: NOW });
    if (!approved.ok) throw new Error(approved.error.message);
    const posted = approved.value.post({ actorId: ACTOR, now: NOW });
    if (!posted.ok) throw new Error(posted.error.message);
    expect(posted.value.snapshot.status).toBe('posted');
    expect(posted.value.snapshot.supplierPartyId).toBe(SUPPLIER);
    expect(posted.value.snapshot.amount.toStorageString()).toBe('120.000000');
  });
});

describe('open item settlement', () => {
  it('settles part, then the rest, and refuses an over-allocation', () => {
    const item = openItem();
    const partial = item.allocate(money('50'), { actorId: ACTOR, now: NOW });
    if (!partial.ok) throw new Error(partial.error.message);
    expect(partial.value.snapshot.settledAmount.toStorageString()).toBe('50.000000');
    expect(partial.value.snapshot.remainingAmount.toStorageString()).toBe('34.750000');
    expect(partial.value.snapshot.status).toBe('partial');

    const over = partial.value.allocate(money('40'), { actorId: ACTOR, now: NOW });
    expect(over.ok).toBe(false);
    if (!over.ok) expect(over.error.code).toBe('ARAP.OVER_ALLOCATE');

    const rest = partial.value.allocate(money('34.75'), { actorId: ACTOR, now: NOW });
    if (!rest.ok) throw new Error(rest.error.message);
    expect(rest.value.snapshot.remainingAmount.toStorageString()).toBe('0.000000');
    expect(rest.value.snapshot.status).toBe('settled');

    const again = rest.value.allocate(money('1'), { actorId: ACTOR, now: NOW });
    expect(again.ok).toBe(false);
    if (!again.ok) expect(again.error.code).toBe('ARAP.OPEN_ITEM_NOT_ALLOCATABLE');
  });

  it('releases an allocation back into what is open', () => {
    const partial = openItem().allocate(money('50'), { actorId: ACTOR, now: NOW });
    if (!partial.ok) throw new Error(partial.error.message);

    const tooMuch = partial.value.release(money('60'), { actorId: ACTOR, now: NOW });
    expect(tooMuch.ok).toBe(false);
    if (!tooMuch.ok) expect(tooMuch.error.code).toBe('ARAP.OVER_RELEASE');

    const released = partial.value.release(money('50'), { actorId: ACTOR, now: NOW });
    if (!released.ok) throw new Error(released.error.message);
    expect(released.value.snapshot.settledAmount.isZero()).toBe(true);
    expect(released.value.snapshot.remainingAmount.toStorageString()).toBe('84.750000');
    expect(released.value.snapshot.status).toBe('open');
  });
});

describe('cash posting rules', () => {
  it('books a receipt as bank debit and receivable credit', () => {
    const lines = buildPostingLines({ type: 'receipt', amount: money('84.75') });
    if (!lines.ok) throw new Error(lines.error.message);
    const byKey = new Map(lines.value.map((line) => [line.accountKey, line]));
    expect(byKey.get('bank.default')?.side).toBe('debit');
    expect(byKey.get('bank.default')?.amount.toStorageString()).toBe('84.750000');
    expect(byKey.get('ar.trade')?.side).toBe('credit');
    expect(byKey.get('ar.trade')?.amount.toStorageString()).toBe('84.750000');
  });

  it('uses the cash account when the money moved in cash', () => {
    const lines = buildPostingLines({
      type: 'receipt',
      amount: money('10'),
      bankKey: 'cash.default',
    });
    if (!lines.ok) throw new Error(lines.error.message);
    const keys = lines.value.map((line) => line.accountKey);
    expect(keys).toContain('cash.default');
    expect(keys).not.toContain('bank.default');
  });

  it('books a payment as payable debit and bank credit', () => {
    const lines = buildPostingLines({ type: 'payment', amount: money('120') });
    if (!lines.ok) throw new Error(lines.error.message);
    const byKey = new Map(lines.value.map((line) => [line.accountKey, line]));
    expect(byKey.get('ap.trade')?.side).toBe('debit');
    expect(byKey.get('ap.trade')?.amount.toStorageString()).toBe('120.000000');
    expect(byKey.get('bank.default')?.side).toBe('credit');
  });
});

import type { Result } from '@wistally/kernel';
import { type Money, failWith, isBusinessDate, ok } from '@wistally/kernel';

import {
  type DocumentStatus,
  type TransitionOutcome,
  requireTransition,
} from '../../platform/model/document-status.js';
import { type PaymentMethod, isPaymentMethod } from './payment-method.js';

const REFERENCE_MAX_LENGTH = 100;
const NOTE_MAX_LENGTH = 200;

export interface ReceiptProps {
  readonly id: string;
  readonly companyId: string;
  readonly docNo: string;
  readonly customerPartyId: string;
  readonly receiptDate: string;
  readonly method: PaymentMethod;
  readonly status: DocumentStatus;
  readonly currency: string;
  readonly amount: Money;
  readonly reference: string | null;
  readonly note: string | null;
  readonly postedAt: Date | null;
  readonly postedBy: string | null;
  /** The receipt this one reverses, if it is a reversal. */
  readonly reversalOfId: string | null;
  readonly createdAt: Date;
  readonly createdBy: string;
  readonly updatedAt: Date;
  readonly updatedBy: string;
  readonly version: number;
}

export interface CreateReceiptInput {
  readonly id: string;
  readonly companyId: string;
  readonly docNo: string;
  readonly customerPartyId: string;
  readonly receiptDate: string;
  readonly method: string;
  readonly amount: Money;
  readonly reference: string | null;
  readonly note: string | null;
  readonly actorId: string;
  readonly now: Date;
}

export interface CreateReceiptReversalInput {
  readonly id: string;
  readonly docNo: string;
  readonly receiptDate: string;
  readonly note: string | null;
  readonly actorId: string;
  readonly now: Date;
}

interface ReceiptActionInput {
  readonly actorId: string;
  readonly now: Date;
}

/**
 * Money received from a customer.
 *
 * Posting books the cash movement only — rule 7 debits the bank or cash
 * account and credits accounts receivable for the whole amount. Which invoices
 * the money settles is decided afterwards by allocations, which are a separate
 * ar-ap concern (`docs/03 §4.2`). An unallocated remainder is a customer
 * credit, not an error.
 */
export class Receipt {
  private constructor(private readonly props: ReceiptProps) {}

  static rehydrate(props: ReceiptProps): Receipt {
    return new Receipt(props);
  }

  static create(input: CreateReceiptInput): Result<Receipt> {
    const method = input.method.trim().toLowerCase();
    if (!isPaymentMethod(method)) {
      return failWith('ARAP.INVALID_METHOD', 'A receipt is paid by bank or in cash', {
        method: input.method,
      });
    }
    if (!isBusinessDate(input.receiptDate)) {
      return failWith('ARAP.INVALID_DATE', 'Use a real YYYY-MM-DD receipt date', {
        receiptDate: input.receiptDate,
      });
    }
    if (input.amount.isZero() || input.amount.isNegative()) {
      return failWith('ARAP.INVALID_AMOUNT', 'A receipt amount must be positive');
    }

    const reference = input.reference?.trim() || null;
    if (reference !== null && reference.length > REFERENCE_MAX_LENGTH) {
      return failWith(
        'ARAP.INVALID_REFERENCE',
        `A reference is at most ${REFERENCE_MAX_LENGTH} characters`,
      );
    }
    const note = input.note?.trim() || null;
    if (note !== null && note.length > NOTE_MAX_LENGTH) {
      return failWith('ARAP.INVALID_NOTE', 'A note is at most 200 characters');
    }

    return ok(
      new Receipt({
        id: input.id,
        companyId: input.companyId,
        docNo: input.docNo,
        customerPartyId: input.customerPartyId,
        receiptDate: input.receiptDate,
        method,
        status: 'draft',
        currency: input.amount.currency,
        amount: input.amount,
        reference,
        note,
        postedAt: null,
        postedBy: null,
        reversalOfId: null,
        createdAt: input.now,
        createdBy: input.actorId,
        updatedAt: input.now,
        updatedBy: input.actorId,
        version: 1,
      }),
    );
  }

  /**
   * Opens the document that reverses this receipt.
   *
   * It copies the customer, amount and method; the reversal then runs the full
   * state machine and posts a reversing journal entry. Allocations must be
   * undone first, so a reversal never leaves a settled invoice behind.
   */
  static createReversal(original: Receipt, input: CreateReceiptReversalInput): Result<Receipt> {
    const props = original.props;
    if (props.status !== 'posted') {
      return failWith('ARAP.RECEIPT_NOT_POSTED', 'Only a posted receipt can be reversed', {
        status: props.status,
      });
    }
    if (props.reversalOfId !== null) {
      return failWith('ARAP.REVERSAL_OF_REVERSAL', 'A reversal cannot itself be reversed');
    }
    if (!isBusinessDate(input.receiptDate)) {
      return failWith('ARAP.INVALID_DATE', 'Use a real YYYY-MM-DD receipt date', {
        receiptDate: input.receiptDate,
      });
    }
    const note = input.note?.trim() || null;
    if (note !== null && note.length > NOTE_MAX_LENGTH) {
      return failWith('ARAP.INVALID_NOTE', 'A note is at most 200 characters');
    }

    return ok(
      new Receipt({
        ...props,
        id: input.id,
        docNo: input.docNo,
        receiptDate: input.receiptDate,
        status: 'draft',
        note,
        postedAt: null,
        postedBy: null,
        reversalOfId: props.id,
        createdAt: input.now,
        createdBy: input.actorId,
        updatedAt: input.now,
        updatedBy: input.actorId,
        version: 1,
      }),
    );
  }

  submit(input: ReceiptActionInput): Result<Receipt> {
    return this.moveTo('submitted', input);
  }

  approve(input: ReceiptActionInput): Result<Receipt> {
    return this.moveTo('approved', input);
  }

  /** Marks the receipt posted; the caller has already written the ledger. */
  post(input: ReceiptActionInput): Result<Receipt> {
    const moved = this.moveTo('posted', input);
    if (!moved.ok) {
      return moved;
    }
    return ok(new Receipt({ ...moved.value.props, postedAt: input.now, postedBy: input.actorId }));
  }

  cancel(input: ReceiptActionInput): Result<Receipt> {
    return this.moveTo('cancelled', input);
  }

  markReversed(input: ReceiptActionInput): Result<Receipt> {
    return this.moveTo('reversed', input);
  }

  get snapshot(): Readonly<ReceiptProps> {
    return this.props;
  }

  private moveTo(to: DocumentStatus, input: ReceiptActionInput): Result<Receipt> {
    const next: Result<TransitionOutcome> = requireTransition(
      this.props,
      to,
      input,
      'receipt',
      'ARAP',
    );
    if (!next.ok) {
      return next;
    }
    return ok(
      new Receipt({
        ...this.props,
        status: next.value.status,
        updatedAt: next.value.updatedAt,
        updatedBy: next.value.updatedBy,
        version: next.value.version,
      }),
    );
  }
}

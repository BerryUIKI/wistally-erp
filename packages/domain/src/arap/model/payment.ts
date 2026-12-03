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

export interface PaymentProps {
  readonly id: string;
  readonly companyId: string;
  readonly docNo: string;
  readonly supplierPartyId: string;
  readonly paymentDate: string;
  readonly method: PaymentMethod;
  readonly status: DocumentStatus;
  readonly currency: string;
  readonly amount: Money;
  readonly reference: string | null;
  readonly note: string | null;
  readonly postedAt: Date | null;
  readonly postedBy: string | null;
  /** The payment this one reverses, if it is a reversal. */
  readonly reversalOfId: string | null;
  readonly createdAt: Date;
  readonly createdBy: string;
  readonly updatedAt: Date;
  readonly updatedBy: string;
  readonly version: number;
}

export interface CreatePaymentInput {
  readonly id: string;
  readonly companyId: string;
  readonly docNo: string;
  readonly supplierPartyId: string;
  readonly paymentDate: string;
  readonly method: string;
  readonly amount: Money;
  readonly reference: string | null;
  readonly note: string | null;
  readonly actorId: string;
  readonly now: Date;
}

export interface CreatePaymentReversalInput {
  readonly id: string;
  readonly docNo: string;
  readonly paymentDate: string;
  readonly note: string | null;
  readonly actorId: string;
  readonly now: Date;
}

interface PaymentActionInput {
  readonly actorId: string;
  readonly now: Date;
}

/**
 * Money paid to a supplier.
 *
 * Posting books rule 8: debit accounts payable, credit the bank or cash
 * account. Allocations decide which bills the money settles, and an
 * unallocated remainder is a prepayment.
 */
export class Payment {
  private constructor(private readonly props: PaymentProps) {}

  static rehydrate(props: PaymentProps): Payment {
    return new Payment(props);
  }

  static create(input: CreatePaymentInput): Result<Payment> {
    const method = input.method.trim().toLowerCase();
    if (!isPaymentMethod(method)) {
      return failWith('ARAP.INVALID_METHOD', 'A payment is made by bank or in cash', {
        method: input.method,
      });
    }
    if (!isBusinessDate(input.paymentDate)) {
      return failWith('ARAP.INVALID_DATE', 'Use a real YYYY-MM-DD payment date', {
        paymentDate: input.paymentDate,
      });
    }
    if (input.amount.isZero() || input.amount.isNegative()) {
      return failWith('ARAP.INVALID_AMOUNT', 'A payment amount must be positive');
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
      new Payment({
        id: input.id,
        companyId: input.companyId,
        docNo: input.docNo,
        supplierPartyId: input.supplierPartyId,
        paymentDate: input.paymentDate,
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

  static createReversal(original: Payment, input: CreatePaymentReversalInput): Result<Payment> {
    const props = original.props;
    if (props.status !== 'posted') {
      return failWith('ARAP.PAYMENT_NOT_POSTED', 'Only a posted payment can be reversed', {
        status: props.status,
      });
    }
    if (props.reversalOfId !== null) {
      return failWith('ARAP.REVERSAL_OF_REVERSAL', 'A reversal cannot itself be reversed');
    }
    if (!isBusinessDate(input.paymentDate)) {
      return failWith('ARAP.INVALID_DATE', 'Use a real YYYY-MM-DD payment date', {
        paymentDate: input.paymentDate,
      });
    }
    const note = input.note?.trim() || null;
    if (note !== null && note.length > NOTE_MAX_LENGTH) {
      return failWith('ARAP.INVALID_NOTE', 'A note is at most 200 characters');
    }

    return ok(
      new Payment({
        ...props,
        id: input.id,
        docNo: input.docNo,
        paymentDate: input.paymentDate,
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

  submit(input: PaymentActionInput): Result<Payment> {
    return this.moveTo('submitted', input);
  }

  approve(input: PaymentActionInput): Result<Payment> {
    return this.moveTo('approved', input);
  }

  /** Marks the payment posted; the caller has already written the ledger. */
  post(input: PaymentActionInput): Result<Payment> {
    const moved = this.moveTo('posted', input);
    if (!moved.ok) {
      return moved;
    }
    return ok(new Payment({ ...moved.value.props, postedAt: input.now, postedBy: input.actorId }));
  }

  cancel(input: PaymentActionInput): Result<Payment> {
    return this.moveTo('cancelled', input);
  }

  markReversed(input: PaymentActionInput): Result<Payment> {
    return this.moveTo('reversed', input);
  }

  get snapshot(): Readonly<PaymentProps> {
    return this.props;
  }

  private moveTo(to: DocumentStatus, input: PaymentActionInput): Result<Payment> {
    const next: Result<TransitionOutcome> = requireTransition(
      this.props,
      to,
      input,
      'payment',
      'ARAP',
    );
    if (!next.ok) {
      return next;
    }
    return ok(
      new Payment({
        ...this.props,
        status: next.value.status,
        updatedAt: next.value.updatedAt,
        updatedBy: next.value.updatedBy,
        version: next.value.version,
      }),
    );
  }
}

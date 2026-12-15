import type { Result } from '@wistally/kernel';
import { Money, failWith, isBusinessDate, ok } from '@wistally/kernel';

export const OPEN_ITEM_TYPES = ['receivable', 'payable'] as const;
export type OpenItemType = (typeof OPEN_ITEM_TYPES)[number];

export const OPEN_ITEM_STATUSES = ['open', 'partial', 'settled', 'written_off'] as const;
export type OpenItemStatus = (typeof OPEN_ITEM_STATUSES)[number];

export const OPEN_ITEM_SOURCE_TYPES = ['sales_invoice', 'purchase_invoice', 'credit_note'] as const;
export type OpenItemSourceType = (typeof OPEN_ITEM_SOURCE_TYPES)[number];

export interface OpenItemProps {
  readonly id: string;
  readonly companyId: string;
  readonly partyId: string;
  readonly type: OpenItemType;
  readonly sourceType: OpenItemSourceType;
  readonly sourceId: string;
  readonly sourceNo: string;
  /** The invoice date. */
  readonly docDate: string;
  /** The invoice date plus the party's payment terms. */
  readonly dueDate: string;
  readonly currency: string;
  readonly totalAmount: Money;
  readonly settledAmount: Money;
  readonly remainingAmount: Money;
  readonly status: OpenItemStatus;
  readonly createdAt: Date;
  readonly createdBy: string;
  readonly updatedAt: Date;
  readonly updatedBy: string;
  readonly version: number;
}

export interface CreateOpenItemInput {
  readonly id: string;
  readonly companyId: string;
  readonly partyId: string;
  readonly type: OpenItemType;
  readonly sourceType: OpenItemSourceType;
  readonly sourceId: string;
  readonly sourceNo: string;
  readonly docDate: string;
  readonly dueDate: string;
  readonly currency: string;
  readonly totalAmount: Money;
  readonly actorId: string;
  readonly now: Date;
}

export interface OpenItemActionInput {
  readonly actorId: string;
  readonly now: Date;
}

/**
 * One amount owed or due, opened by a posting invoice.
 *
 * It is the single source of truth for receivables and payables
 * (`docs/03 §4.1`): settlement never touches the ledger directly, it moves
 * `settledAmount` and the remaining amount follows. Allocations link a posted
 * receipt or payment to an item; un-allocation releases the amount again.
 */
export class OpenItem {
  private constructor(private readonly props: OpenItemProps) {}

  static rehydrate(props: OpenItemProps): OpenItem {
    return new OpenItem(props);
  }

  static create(input: CreateOpenItemInput): Result<OpenItem> {
    if (!isBusinessDate(input.docDate)) {
      return failWith('ARAP.INVALID_DOC_DATE', 'Use a real YYYY-MM-DD invoice date', {
        docDate: input.docDate,
      });
    }
    if (!isBusinessDate(input.dueDate)) {
      return failWith('ARAP.INVALID_DUE_DATE', 'Use a real YYYY-MM-DD due date', {
        dueDate: input.dueDate,
      });
    }
    if (input.dueDate < input.docDate) {
      return failWith('ARAP.INVALID_DUE_DATE', 'A due date cannot be before the invoice date', {
        docDate: input.docDate,
        dueDate: input.dueDate,
      });
    }
    if (input.totalAmount.isNegative()) {
      return failWith('ARAP.INVALID_AMOUNT', 'An open item amount cannot be negative');
    }
    if (input.sourceId.trim().length === 0 || input.sourceNo.trim().length === 0) {
      return failWith('ARAP.SOURCE_REQUIRED', 'An open item needs the document that opened it');
    }

    const zero = Money.zero(input.currency);
    return ok(
      new OpenItem({
        id: input.id,
        companyId: input.companyId,
        partyId: input.partyId,
        type: input.type,
        sourceType: input.sourceType,
        sourceId: input.sourceId,
        sourceNo: input.sourceNo,
        docDate: input.docDate,
        dueDate: input.dueDate,
        currency: input.currency,
        totalAmount: input.totalAmount,
        settledAmount: zero,
        remainingAmount: input.totalAmount,
        status: input.totalAmount.isZero() ? 'settled' : 'open',
        createdAt: input.now,
        createdBy: input.actorId,
        updatedAt: input.now,
        updatedBy: input.actorId,
        version: 1,
      }),
    );
  }

  /**
   * Settles part or all of the remaining amount.
   *
   * The caller checks that the receipt or payment belongs to this party, runs
   * in the right direction and has the money left to give; this method owns the
   * amount invariants of the item itself.
   */
  allocate(amount: Money, input: OpenItemActionInput): Result<OpenItem> {
    if (this.props.status === 'settled' || this.props.status === 'written_off') {
      return failWith(
        'ARAP.OPEN_ITEM_NOT_ALLOCATABLE',
        'This open item cannot take any more allocations',
        { status: this.props.status },
      );
    }
    if (amount.currency !== this.props.currency) {
      return failWith('ARAP.CURRENCY_MISMATCH', 'An allocation must use the item currency', {
        itemCurrency: this.props.currency,
        allocationCurrency: amount.currency,
      });
    }
    if (amount.isZero() || amount.isNegative()) {
      return failWith('ARAP.INVALID_AMOUNT', 'An allocation must be positive');
    }
    if (amount.compare(this.props.remainingAmount) > 0) {
      return failWith('ARAP.OVER_ALLOCATE', 'An allocation cannot exceed what is still open', {
        remaining: this.props.remainingAmount.toStorageString(),
        requested: amount.toStorageString(),
      });
    }

    const settled = this.props.settledAmount.add(amount);
    const remaining = this.props.totalAmount.sub(settled);
    return ok(
      new OpenItem({
        ...this.props,
        settledAmount: settled,
        remainingAmount: remaining,
        status: remaining.isZero() ? 'settled' : 'partial',
        updatedAt: input.now,
        updatedBy: input.actorId,
        version: this.props.version + 1,
      }),
    );
  }

  /** Undoes an allocation, putting the amount back into what is open. */
  release(amount: Money, input: OpenItemActionInput): Result<OpenItem> {
    if (this.props.status === 'written_off') {
      return failWith('ARAP.OPEN_ITEM_NOT_ALLOCATABLE', 'This open item was written off');
    }
    if (amount.currency !== this.props.currency) {
      return failWith('ARAP.CURRENCY_MISMATCH', 'An allocation must use the item currency', {
        itemCurrency: this.props.currency,
        allocationCurrency: amount.currency,
      });
    }
    if (amount.isZero() || amount.isNegative()) {
      return failWith('ARAP.INVALID_AMOUNT', 'A released amount must be positive');
    }
    if (amount.compare(this.props.settledAmount) > 0) {
      return failWith('ARAP.OVER_RELEASE', 'Cannot release more than has been settled', {
        settled: this.props.settledAmount.toStorageString(),
        requested: amount.toStorageString(),
      });
    }

    const settled = this.props.settledAmount.sub(amount);
    return ok(
      new OpenItem({
        ...this.props,
        settledAmount: settled,
        remainingAmount: this.props.totalAmount.sub(settled),
        status: settled.isZero() ? 'open' : 'partial',
        updatedAt: input.now,
        updatedBy: input.actorId,
        version: this.props.version + 1,
      }),
    );
  }

  get snapshot(): Readonly<OpenItemProps> {
    return this.props;
  }
}

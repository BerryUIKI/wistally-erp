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

/**
 * One amount owed or due, opened by a posting invoice.
 *
 * It is the single source of truth for receivables and payables
 * (`docs/03 §4.1`): settlement never touches the ledger directly, it moves
 * `settledAmount` and the remaining amount follows. Allocations arrive with
 * M5; until then an item is opened and stays whole.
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

  get snapshot(): Readonly<OpenItemProps> {
    return this.props;
  }
}

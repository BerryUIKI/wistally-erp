import type { Result } from '@wistally/kernel';
import { type Money, type Quantity, failWith, isBusinessDate, ok } from '@wistally/kernel';

import { lineAmounts, sumLineAmounts } from '../../platform/model/amounts.js';
import {
  type DocumentStatus,
  type TransitionOutcome,
  requireTransition,
} from '../../platform/model/document-status.js';
import type { GoodsReceipt } from './goods-receipt.js';

const MAX_LINES = 200;
const NOTE_MAX_LENGTH = 200;

export interface PurchaseReturnLineProps {
  readonly id: string;
  readonly purchaseReturnId: string;
  readonly lineNo: number;
  readonly goodsReceiptLineId: string;
  readonly purchaseOrderLineId: string;
  readonly itemId: string;
  readonly quantity: Quantity;
  /** The receipt's tax-exclusive price; a return leaves at the cost it arrived at. */
  readonly unitPrice: Money;
  readonly taxRate: Quantity;
  readonly netAmount: Money;
  readonly taxAmount: Money;
  readonly grossAmount: Money;
}

export interface PurchaseReturnProps {
  readonly id: string;
  readonly companyId: string;
  readonly docNo: string;
  readonly goodsReceiptId: string;
  readonly purchaseOrderId: string;
  readonly supplierPartyId: string;
  readonly warehouseId: string;
  readonly returnDate: string;
  readonly status: DocumentStatus;
  readonly currency: string;
  readonly netAmount: Money;
  readonly taxAmount: Money;
  readonly grossAmount: Money;
  readonly note: string | null;
  readonly lines: readonly PurchaseReturnLineProps[];
  readonly postedAt: Date | null;
  readonly postedBy: string | null;
  readonly createdAt: Date;
  readonly createdBy: string;
  readonly updatedAt: Date;
  readonly updatedBy: string;
  readonly version: number;
}

export interface CreatePurchaseReturnLineInput {
  readonly id: string;
  readonly goodsReceiptLineId: string;
  readonly quantity: Quantity;
}

export interface CreatePurchaseReturnInput {
  readonly id: string;
  readonly companyId: string;
  readonly docNo: string;
  /** The posted receipt the goods came in on, with its invoiced and returned quantities. */
  readonly receipt: GoodsReceipt;
  readonly returnDate: string;
  readonly note: string | null;
  readonly lines: readonly CreatePurchaseReturnLineInput[];
  readonly actorId: string;
  readonly now: Date;
}

interface ReturnInput {
  readonly actorId: string;
  readonly now: Date;
}

/**
 * Goods going back to the supplier.
 *
 * A return draws on a posted receipt and is limited to what is neither invoiced
 * nor already returned — goods that were invoiced are reversed through the
 * invoice first. Posting issues the stock out at the receipt's cost and takes
 * the accrual (GRNI) and its pending VAT back out.
 */
export class PurchaseReturn {
  private constructor(private readonly props: PurchaseReturnProps) {}

  static rehydrate(props: PurchaseReturnProps): PurchaseReturn {
    return new PurchaseReturn(props);
  }

  static create(input: CreatePurchaseReturnInput): Result<PurchaseReturn> {
    const receipt = input.receipt.snapshot;
    if (receipt.status !== 'posted') {
      return failWith('PURCHASING.RECEIPT_NOT_POSTED', 'Only a posted receipt can be returned', {
        status: receipt.status,
      });
    }
    if (receipt.companyId !== input.companyId) {
      return failWith('PURCHASING.RECEIPT_NOT_FOUND', 'Goods receipt not found');
    }
    if (!isBusinessDate(input.returnDate)) {
      return failWith('PURCHASING.INVALID_RETURN_DATE', 'Use a real YYYY-MM-DD return date', {
        returnDate: input.returnDate,
      });
    }
    const note = input.note?.trim() || null;
    if (note !== null && note.length > NOTE_MAX_LENGTH) {
      return failWith('PURCHASING.INVALID_NOTE', 'A note is at most 200 characters');
    }
    if (input.lines.length === 0) {
      return failWith('PURCHASING.RETURN_EMPTY', 'A return needs at least one line');
    }
    if (input.lines.length > MAX_LINES) {
      return failWith('PURCHASING.RETURN_TOO_LARGE', `A return holds at most ${MAX_LINES} lines`);
    }

    const seen = new Set<string>();
    const lines: PurchaseReturnLineProps[] = [];
    for (const [index, line] of input.lines.entries()) {
      if (seen.has(line.goodsReceiptLineId)) {
        return failWith(
          'PURCHASING.DUPLICATE_RECEIPT_LINE',
          'A receipt line appears twice in the return',
          { goodsReceiptLineId: line.goodsReceiptLineId },
        );
      }
      seen.add(line.goodsReceiptLineId);

      const receiptLine = input.receipt.lineById(line.goodsReceiptLineId);
      if (!receiptLine) {
        return failWith(
          'PURCHASING.RECEIPT_LINE_NOT_FOUND',
          'That line is not on this goods receipt',
          { goodsReceiptLineId: line.goodsReceiptLineId },
        );
      }
      const returnable = input.receipt.outstandingToReturn(receiptLine);
      if (line.quantity.isZero() || line.quantity.isNegative()) {
        return failWith('PURCHASING.INVALID_QUANTITY', 'A returned quantity must be positive', {
          goodsReceiptLineId: line.goodsReceiptLineId,
        });
      }
      if (line.quantity.compare(returnable) > 0) {
        return failWith(
          'PURCHASING.OVER_RETURN',
          'Returned quantity cannot exceed what is neither invoiced nor already returned',
          {
            goodsReceiptLineId: line.goodsReceiptLineId,
            itemId: receiptLine.itemId,
            returnable: returnable.toStorageString(),
            requested: line.quantity.toStorageString(),
          },
        );
      }

      const amounts = lineAmounts(line.quantity, receiptLine.unitPrice, receiptLine.taxRate);
      if (!amounts.ok) {
        return amounts;
      }
      lines.push({
        id: line.id,
        purchaseReturnId: input.id,
        lineNo: index + 1,
        goodsReceiptLineId: receiptLine.id,
        purchaseOrderLineId: receiptLine.purchaseOrderLineId,
        itemId: receiptLine.itemId,
        quantity: line.quantity,
        unitPrice: receiptLine.unitPrice,
        taxRate: receiptLine.taxRate,
        netAmount: amounts.value.net,
        taxAmount: amounts.value.tax,
        grossAmount: amounts.value.gross,
      });
    }

    const totals = sumLineAmounts(
      lines.map((line) => ({
        net: line.netAmount,
        tax: line.taxAmount,
        gross: line.grossAmount,
      })),
      receipt.currency,
    );

    return ok(
      new PurchaseReturn({
        id: input.id,
        companyId: input.companyId,
        docNo: input.docNo,
        goodsReceiptId: receipt.id,
        purchaseOrderId: receipt.purchaseOrderId,
        supplierPartyId: receipt.supplierPartyId,
        warehouseId: receipt.warehouseId,
        returnDate: input.returnDate,
        status: 'draft',
        currency: receipt.currency,
        netAmount: totals.net,
        taxAmount: totals.tax,
        grossAmount: totals.gross,
        note,
        lines,
        postedAt: null,
        postedBy: null,
        createdAt: input.now,
        createdBy: input.actorId,
        updatedAt: input.now,
        updatedBy: input.actorId,
        version: 1,
      }),
    );
  }

  submit(input: ReturnInput): Result<PurchaseReturn> {
    return this.moveTo('submitted', input);
  }

  approve(input: ReturnInput): Result<PurchaseReturn> {
    return this.moveTo('approved', input);
  }

  /** Marks the return posted; the caller has already written stock and ledger. */
  post(input: ReturnInput): Result<PurchaseReturn> {
    const moved = this.moveTo('posted', input);
    if (!moved.ok) {
      return moved;
    }
    return ok(
      new PurchaseReturn({ ...moved.value.snapshot, postedAt: input.now, postedBy: input.actorId }),
    );
  }

  cancel(input: ReturnInput): Result<PurchaseReturn> {
    return this.moveTo('cancelled', input);
  }

  lineById(lineId: string): PurchaseReturnLineProps | null {
    return this.props.lines.find((line) => line.id === lineId) ?? null;
  }

  private moveTo(to: DocumentStatus, input: ReturnInput): Result<PurchaseReturn> {
    const next: Result<TransitionOutcome> = requireTransition(
      this.props,
      to,
      input,
      'purchase return',
    );
    if (!next.ok) {
      return next;
    }
    return ok(
      new PurchaseReturn({
        ...this.props,
        status: next.value.status,
        updatedAt: next.value.updatedAt,
        updatedBy: next.value.updatedBy,
        version: next.value.version,
      }),
    );
  }

  get snapshot(): Readonly<PurchaseReturnProps> {
    return this.props;
  }
}

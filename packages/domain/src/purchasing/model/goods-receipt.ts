import type { Result } from '@wistally/kernel';
import { type Money, type Quantity, failWith, isBusinessDate, ok } from '@wistally/kernel';

import { lineAmounts, sumLineAmounts } from './amounts.js';
import {
  type DocumentStatus,
  type TransitionOutcome,
  requireTransition,
} from './document-status.js';
import type { PurchaseOrder } from './purchase-order.js';

const MAX_LINES = 200;
const NOTE_MAX_LENGTH = 200;

export interface GoodsReceiptLineProps {
  readonly id: string;
  readonly goodsReceiptId: string;
  readonly purchaseOrderLineId: string;
  readonly lineNo: number;
  readonly itemId: string;
  readonly quantity: Quantity;
  /** Snapshot of the order line's tax-exclusive price at the moment of receipt. */
  readonly unitPrice: Money;
  readonly taxRate: Quantity;
  readonly netAmount: Money;
  readonly taxAmount: Money;
  readonly grossAmount: Money;
}

export interface GoodsReceiptProps {
  readonly id: string;
  readonly companyId: string;
  readonly docNo: string;
  readonly purchaseOrderId: string;
  readonly supplierPartyId: string;
  readonly warehouseId: string;
  readonly receiptDate: string;
  readonly status: DocumentStatus;
  readonly currency: string;
  readonly netAmount: Money;
  readonly taxAmount: Money;
  readonly grossAmount: Money;
  readonly note: string | null;
  readonly lines: readonly GoodsReceiptLineProps[];
  readonly postedAt: Date | null;
  readonly postedBy: string | null;
  readonly createdAt: Date;
  readonly createdBy: string;
  readonly updatedAt: Date;
  readonly updatedBy: string;
  readonly version: number;
}

export interface CreateGoodsReceiptLineInput {
  readonly id: string;
  readonly purchaseOrderLineId: string;
  readonly quantity: Quantity;
}

export interface CreateGoodsReceiptInput {
  readonly id: string;
  readonly companyId: string;
  readonly docNo: string;
  /** The order this receipt draws from, with its remaining quantities. */
  readonly order: PurchaseOrder;
  readonly receiptDate: string;
  readonly note: string | null;
  readonly lines: readonly CreateGoodsReceiptLineInput[];
  readonly actorId: string;
  readonly now: Date;
}

interface ReceiptInput {
  readonly actorId: string;
  readonly now: Date;
}

/**
 * Goods arriving against an approved purchase order.
 *
 * Creating a receipt snapshots the order's prices, so a later price change on
 * the order cannot restate what was already received. Posting is the only step
 * with stock and ledger effects; it happens in one transaction with them.
 */
export class GoodsReceipt {
  private constructor(private readonly props: GoodsReceiptProps) {}

  static rehydrate(props: GoodsReceiptProps): GoodsReceipt {
    return new GoodsReceipt(props);
  }

  static create(input: CreateGoodsReceiptInput): Result<GoodsReceipt> {
    const order = input.order.snapshot;
    if (order.status !== 'approved') {
      return failWith(
        'PURCHASING.ORDER_NOT_APPROVED',
        'Goods can only be received against an approved order',
        { status: order.status },
      );
    }
    if (order.companyId !== input.companyId) {
      return failWith('PURCHASING.ORDER_NOT_FOUND', 'Purchase order not found');
    }
    if (!isBusinessDate(input.receiptDate)) {
      return failWith('PURCHASING.INVALID_RECEIPT_DATE', 'Use a real YYYY-MM-DD receipt date', {
        receiptDate: input.receiptDate,
      });
    }
    const note = input.note?.trim() || null;
    if (note !== null && note.length > NOTE_MAX_LENGTH) {
      return failWith('PURCHASING.INVALID_NOTE', 'A note is at most 200 characters');
    }
    if (input.lines.length === 0) {
      return failWith('PURCHASING.RECEIPT_EMPTY', 'A receipt needs at least one line');
    }
    if (input.lines.length > MAX_LINES) {
      return failWith('PURCHASING.RECEIPT_TOO_LARGE', `A receipt holds at most ${MAX_LINES} lines`);
    }

    const seen = new Set<string>();
    const lines: GoodsReceiptLineProps[] = [];
    for (const [index, line] of input.lines.entries()) {
      if (seen.has(line.purchaseOrderLineId)) {
        return failWith(
          'PURCHASING.DUPLICATE_ORDER_LINE',
          'An order line appears twice in the receipt',
          { purchaseOrderLineId: line.purchaseOrderLineId },
        );
      }
      seen.add(line.purchaseOrderLineId);

      const orderLine = input.order.lineById(line.purchaseOrderLineId);
      if (!orderLine) {
        return failWith(
          'PURCHASING.ORDER_LINE_NOT_FOUND',
          'That line is not on this purchase order',
          { purchaseOrderLineId: line.purchaseOrderLineId },
        );
      }
      if (line.quantity.isZero() || line.quantity.isNegative()) {
        return failWith('PURCHASING.INVALID_QUANTITY', 'A received quantity must be positive', {
          purchaseOrderLineId: line.purchaseOrderLineId,
        });
      }
      const remaining = input.order.remainingQuantity(orderLine);
      if (line.quantity.compare(remaining) > 0) {
        return failWith(
          'PURCHASING.OVER_RECEIPT',
          'Received quantity cannot exceed what is still outstanding',
          {
            purchaseOrderLineId: line.purchaseOrderLineId,
            itemId: orderLine.itemId,
            remaining: remaining.toStorageString(),
            requested: line.quantity.toStorageString(),
          },
        );
      }

      const amounts = lineAmounts(line.quantity, orderLine.unitPrice, orderLine.taxRate);
      if (!amounts.ok) {
        return amounts;
      }
      lines.push({
        id: line.id,
        goodsReceiptId: input.id,
        purchaseOrderLineId: orderLine.id,
        lineNo: index + 1,
        itemId: orderLine.itemId,
        quantity: line.quantity,
        unitPrice: orderLine.unitPrice,
        taxRate: orderLine.taxRate,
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
      order.currency,
    );

    return ok(
      new GoodsReceipt({
        id: input.id,
        companyId: input.companyId,
        docNo: input.docNo,
        purchaseOrderId: order.id,
        supplierPartyId: order.supplierPartyId,
        warehouseId: order.warehouseId,
        receiptDate: input.receiptDate,
        status: 'draft',
        currency: order.currency,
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

  submit(input: ReceiptInput): Result<GoodsReceipt> {
    return this.moveTo('submitted', input);
  }

  approve(input: ReceiptInput): Result<GoodsReceipt> {
    return this.moveTo('approved', input);
  }

  /** Marks the receipt posted; the caller has already written stock and ledger. */
  post(input: ReceiptInput): Result<GoodsReceipt> {
    const moved = this.moveTo('posted', input);
    if (!moved.ok) {
      return moved;
    }
    return ok(
      new GoodsReceipt({ ...moved.value.snapshot, postedAt: input.now, postedBy: input.actorId }),
    );
  }

  cancel(input: ReceiptInput): Result<GoodsReceipt> {
    return this.moveTo('cancelled', input);
  }

  private moveTo(to: DocumentStatus, input: ReceiptInput): Result<GoodsReceipt> {
    const next: Result<TransitionOutcome> = requireTransition(
      this.props,
      to,
      input,
      'goods receipt',
    );
    if (!next.ok) {
      return next;
    }
    return ok(
      new GoodsReceipt({
        ...this.props,
        status: next.value.status,
        updatedAt: next.value.updatedAt,
        updatedBy: next.value.updatedBy,
        version: next.value.version,
      }),
    );
  }

  get snapshot(): Readonly<GoodsReceiptProps> {
    return this.props;
  }
}

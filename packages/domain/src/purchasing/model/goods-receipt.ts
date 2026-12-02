import type { Result } from '@wistally/kernel';
import { type Money, Quantity, failWith, isBusinessDate, ok } from '@wistally/kernel';

import { lineAmounts, sumLineAmounts } from '../../platform/model/amounts.js';
import {
  type DocumentStatus,
  type TransitionOutcome,
  requireTransition,
} from '../../platform/model/document-status.js';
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
  /** How much of this line has already been invoiced. Materialized for checks. */
  readonly invoicedQuantity: Quantity;
  /** How much of this line has been returned to the supplier. */
  readonly returnedQuantity: Quantity;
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
  /** Set on the document that reverses another one; null on originals. */
  readonly reversalOfId: string | null;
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

export interface CreateGoodsReceiptReversalInput {
  readonly id: string;
  readonly docNo: string;
  readonly receiptDate: string;
  readonly note: string | null;
  readonly lineIds: readonly string[];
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
        invoicedQuantity: Quantity.zero(),
        returnedQuantity: Quantity.zero(),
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
   * Opens the document that reverses `original`.
   *
   * The reversal copies the original's lines and quantities: posting it issues
   * those quantities back out at the original cost and reverses the journal
   * entry. It runs the ordinary state machine, so it is approved before it can
   * post, and a document can be reversed only once.
   */
  static createReversal(
    original: GoodsReceipt,
    input: CreateGoodsReceiptReversalInput,
  ): Result<GoodsReceipt> {
    const props = original.snapshot;
    if (props.status !== 'posted') {
      return failWith('PURCHASING.RECEIPT_NOT_POSTED', 'Only a posted receipt can be reversed', {
        status: props.status,
      });
    }
    if (props.reversalOfId !== null) {
      return failWith('PURCHASING.REVERSAL_OF_REVERSAL', 'A reversing receipt cannot be reversed');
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
    if (input.lineIds.length !== props.lines.length) {
      return failWith('PURCHASING.INVALID_LINE_COUNT', 'Every original line needs a reversal line');
    }

    const lines: GoodsReceiptLineProps[] = props.lines.map((line, index) => ({
      ...line,
      id: input.lineIds[index] as string,
      goodsReceiptId: input.id,
      invoicedQuantity: Quantity.zero(),
      returnedQuantity: Quantity.zero(),
    }));

    return ok(
      new GoodsReceipt({
        id: input.id,
        companyId: props.companyId,
        docNo: input.docNo,
        purchaseOrderId: props.purchaseOrderId,
        supplierPartyId: props.supplierPartyId,
        warehouseId: props.warehouseId,
        receiptDate: input.receiptDate,
        status: 'draft',
        currency: props.currency,
        netAmount: props.netAmount,
        taxAmount: props.taxAmount,
        grossAmount: props.grossAmount,
        note,
        lines,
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

  /**
   * Adds invoiced quantities to the lines, refusing anything beyond what was
   * received.
   *
   * `docs/02 §4.5`: one receipt may be invoiced by several invoices, but the
   * cumulative invoiced quantity never exceeds the received quantity. The
   * caller holds the receipt row lock for the whole posting.
   */
  recordInvoice(
    invoices: readonly { readonly lineId: string; readonly quantity: Quantity }[],
    input: { readonly actorId: string; readonly now: Date },
  ): Result<GoodsReceipt> {
    if (this.props.status !== 'posted') {
      return failWith('PURCHASING.RECEIPT_NOT_POSTED', 'Only a posted receipt can be invoiced', {
        status: this.props.status,
      });
    }

    const byLine = new Map<string, Quantity>();
    for (const invoice of invoices) {
      if (invoice.quantity.isZero() || invoice.quantity.isNegative()) {
        return failWith('PURCHASING.INVALID_QUANTITY', 'An invoiced quantity must be positive');
      }
      const known = this.props.lines.some((line) => line.id === invoice.lineId);
      if (!known) {
        return failWith('PURCHASING.RECEIPT_LINE_NOT_FOUND', 'That line is not on this receipt', {
          lineId: invoice.lineId,
        });
      }
      byLine.set(
        invoice.lineId,
        (byLine.get(invoice.lineId) ?? Quantity.zero()).add(invoice.quantity),
      );
    }

    const lines: GoodsReceiptLineProps[] = [];
    for (const line of this.props.lines) {
      const extra = byLine.get(line.id);
      if (extra === undefined) {
        lines.push(line);
        continue;
      }
      const invoiced = line.invoicedQuantity.add(extra);
      if (invoiced.compare(line.quantity) > 0) {
        return failWith(
          'PURCHASING.OVER_INVOICE',
          'Invoiced quantity cannot exceed the received quantity',
          {
            lineId: line.id,
            itemId: line.itemId,
            received: line.quantity.toStorageString(),
            alreadyInvoiced: line.invoicedQuantity.toStorageString(),
            requested: extra.toStorageString(),
          },
        );
      }
      lines.push({ ...line, invoicedQuantity: invoiced });
    }

    return ok(
      new GoodsReceipt({
        ...this.props,
        lines,
        updatedAt: input.now,
        updatedBy: input.actorId,
        version: this.props.version + 1,
      }),
    );
  }

  lineById(lineId: string): GoodsReceiptLineProps | null {
    return this.props.lines.find((line) => line.id === lineId) ?? null;
  }

  /**
   * Adds returned quantities to the lines when goods go back to the supplier.
   *
   * A return draws on what is neither invoiced nor already returned: the
   * invoice path owns its quantities, so goods that were invoiced are reversed
   * through the invoice first.
   */
  recordReturn(
    lines: readonly { readonly lineId: string; readonly quantity: Quantity }[],
    input: { readonly actorId: string; readonly now: Date },
  ): Result<GoodsReceipt> {
    if (this.props.status !== 'posted') {
      return failWith('PURCHASING.RECEIPT_NOT_POSTED', 'Only a posted receipt can be returned', {
        status: this.props.status,
      });
    }

    const byLine = new Map<string, Quantity>();
    for (const line of lines) {
      if (line.quantity.isZero() || line.quantity.isNegative()) {
        return failWith('PURCHASING.INVALID_QUANTITY', 'A returned quantity must be positive');
      }
      if (!this.props.lines.some((candidate) => candidate.id === line.lineId)) {
        return failWith('PURCHASING.RECEIPT_LINE_NOT_FOUND', 'That line is not on this receipt', {
          lineId: line.lineId,
        });
      }
      byLine.set(line.lineId, (byLine.get(line.lineId) ?? Quantity.zero()).add(line.quantity));
    }

    const updated: GoodsReceiptLineProps[] = [];
    for (const line of this.props.lines) {
      const extra = byLine.get(line.id);
      if (extra === undefined) {
        updated.push(line);
        continue;
      }
      const returned = line.returnedQuantity.add(extra);
      const returnable = this.outstandingToReturn(line);
      if (extra.compare(returnable) > 0) {
        return failWith(
          'PURCHASING.OVER_RETURN',
          'Returned quantity cannot exceed what is neither invoiced nor already returned',
          {
            lineId: line.id,
            itemId: line.itemId,
            returnable: returnable.toStorageString(),
            requested: extra.toStorageString(),
          },
        );
      }
      updated.push({ ...line, returnedQuantity: returned });
    }

    return ok(
      new GoodsReceipt({
        ...this.props,
        lines: updated,
        updatedAt: input.now,
        updatedBy: input.actorId,
        version: this.props.version + 1,
      }),
    );
  }

  /** Received minus invoiced minus already returned. Never negative. */
  outstandingToReturn(line: GoodsReceiptLineProps): Quantity {
    const remaining = line.quantity.sub(line.invoicedQuantity).sub(line.returnedQuantity);
    return remaining.isNegative() ? Quantity.zero() : remaining;
  }

  /** Received minus already invoiced. Never negative. */
  outstandingToInvoice(line: GoodsReceiptLineProps): Quantity {
    const remaining = line.quantity.sub(line.invoicedQuantity);
    return remaining.isNegative() ? Quantity.zero() : remaining;
  }

  /** Marks the original reversed once its reversal has posted. */
  markReversed(input: ReceiptInput): Result<GoodsReceipt> {
    return this.moveTo('reversed', input);
  }

  /**
   * Takes invoiced quantities back off the lines when an invoice is reversed,
   * so the same goods can be invoiced again.
   */
  releaseInvoice(
    invoices: readonly { readonly lineId: string; readonly quantity: Quantity }[],
    input: { readonly actorId: string; readonly now: Date },
  ): Result<GoodsReceipt> {
    const byLine = new Map<string, Quantity>();
    for (const invoice of invoices) {
      byLine.set(
        invoice.lineId,
        (byLine.get(invoice.lineId) ?? Quantity.zero()).add(invoice.quantity),
      );
    }

    const lines: GoodsReceiptLineProps[] = [];
    for (const line of this.props.lines) {
      const taken = byLine.get(line.id);
      if (taken === undefined) {
        lines.push(line);
        continue;
      }
      const invoiced = line.invoicedQuantity.sub(taken);
      if (invoiced.isNegative()) {
        return failWith(
          'PURCHASING.INVOICED_BELOW_ZERO',
          'An invoice cannot release more than it invoiced',
          { lineId: line.id, alreadyInvoiced: line.invoicedQuantity.toStorageString() },
        );
      }
      lines.push({ ...line, invoicedQuantity: invoiced });
    }

    return ok(
      new GoodsReceipt({
        ...this.props,
        lines,
        updatedAt: input.now,
        updatedBy: input.actorId,
        version: this.props.version + 1,
      }),
    );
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

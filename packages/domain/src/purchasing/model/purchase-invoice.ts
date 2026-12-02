import type { Result } from '@wistally/kernel';
import { Money, type Quantity, failWith, isBusinessDate, ok } from '@wistally/kernel';

import { lineAmounts, sumLineAmounts, taxOn } from '../../platform/model/amounts.js';
import {
  type DocumentStatus,
  type TransitionOutcome,
  requireTransition,
} from '../../platform/model/document-status.js';
import type { GoodsReceipt } from './goods-receipt.js';

const MAX_LINES = 200;
const NOTE_MAX_LENGTH = 200;

export interface PurchaseInvoiceLineProps {
  readonly id: string;
  readonly purchaseInvoiceId: string;
  readonly lineNo: number;
  readonly goodsReceiptLineId: string;
  readonly purchaseOrderLineId: string;
  readonly itemId: string;
  readonly quantity: Quantity;
  /** The price this invoice charges, tax exclusive. May differ from the receipt. */
  readonly unitPrice: Money;
  readonly taxRate: Quantity;
  readonly netAmount: Money;
  readonly taxAmount: Money;
  readonly grossAmount: Money;
  /** What the receipt accrued for these quantities, reversed when the invoice posts. */
  readonly accruedNetAmount: Money;
  readonly accruedTaxAmount: Money;
}

export interface PurchaseInvoiceProps {
  readonly id: string;
  readonly companyId: string;
  readonly docNo: string;
  readonly goodsReceiptId: string;
  readonly purchaseOrderId: string;
  readonly supplierPartyId: string;
  readonly invoiceDate: string;
  /** The invoice date plus the supplier's payment terms. */
  readonly dueDate: string;
  readonly status: DocumentStatus;
  readonly currency: string;
  readonly netAmount: Money;
  readonly taxAmount: Money;
  readonly grossAmount: Money;
  readonly note: string | null;
  readonly lines: readonly PurchaseInvoiceLineProps[];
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

export interface CreatePurchaseInvoiceLineInput {
  readonly id: string;
  readonly goodsReceiptLineId: string;
  readonly quantity: Quantity;
  /** Tax exclusive, in the receipt's currency. */
  readonly unitPrice: Money;
  readonly taxRate: Quantity;
}

export interface CreatePurchaseInvoiceInput {
  readonly id: string;
  readonly companyId: string;
  readonly docNo: string;
  /** The posted receipt being invoiced, with its invoiced quantities. */
  readonly receipt: GoodsReceipt;
  readonly invoiceDate: string;
  readonly dueDate: string;
  readonly note: string | null;
  readonly lines: readonly CreatePurchaseInvoiceLineInput[];
  readonly actorId: string;
  readonly now: Date;
}

interface InvoiceInput {
  readonly actorId: string;
  readonly now: Date;
}

export interface CreatePurchaseInvoiceReversalInput {
  readonly id: string;
  readonly docNo: string;
  readonly invoiceDate: string;
  readonly note: string | null;
  readonly lineIds: readonly string[];
  readonly actorId: string;
  readonly now: Date;
}

/**
 * A supplier's invoice for goods that were received.
 *
 * Each line draws on one receipt line and can never exceed what is still
 * uninvoiced there. The invoice price may differ from the receipt's: posting
 * reverses the accrual at the receipt price and books the difference to
 * inventory (`docs/03 §5.3` rules 2 and 2b).
 */
export class PurchaseInvoice {
  private constructor(private readonly props: PurchaseInvoiceProps) {}

  static rehydrate(props: PurchaseInvoiceProps): PurchaseInvoice {
    return new PurchaseInvoice(props);
  }

  static create(input: CreatePurchaseInvoiceInput): Result<PurchaseInvoice> {
    const receipt = input.receipt.snapshot;
    if (receipt.status !== 'posted') {
      return failWith('PURCHASING.RECEIPT_NOT_POSTED', 'Only a posted receipt can be invoiced', {
        status: receipt.status,
      });
    }
    if (receipt.companyId !== input.companyId) {
      return failWith('PURCHASING.RECEIPT_NOT_FOUND', 'Goods receipt not found');
    }
    if (!isBusinessDate(input.invoiceDate)) {
      return failWith('PURCHASING.INVALID_INVOICE_DATE', 'Use a real YYYY-MM-DD invoice date', {
        invoiceDate: input.invoiceDate,
      });
    }
    if (!isBusinessDate(input.dueDate)) {
      return failWith('PURCHASING.INVALID_DUE_DATE', 'Use a real YYYY-MM-DD due date', {
        dueDate: input.dueDate,
      });
    }
    if (input.dueDate < input.invoiceDate) {
      return failWith(
        'PURCHASING.INVALID_DUE_DATE',
        'A due date cannot be before the invoice date',
        {
          invoiceDate: input.invoiceDate,
          dueDate: input.dueDate,
        },
      );
    }
    const note = input.note?.trim() || null;
    if (note !== null && note.length > NOTE_MAX_LENGTH) {
      return failWith('PURCHASING.INVALID_NOTE', 'A note is at most 200 characters');
    }
    if (input.lines.length === 0) {
      return failWith('PURCHASING.INVOICE_EMPTY', 'An invoice needs at least one line');
    }
    if (input.lines.length > MAX_LINES) {
      return failWith(
        'PURCHASING.INVOICE_TOO_LARGE',
        `An invoice holds at most ${MAX_LINES} lines`,
      );
    }

    const seen = new Set<string>();
    const lines: PurchaseInvoiceLineProps[] = [];
    for (const [index, line] of input.lines.entries()) {
      if (seen.has(line.goodsReceiptLineId)) {
        return failWith(
          'PURCHASING.DUPLICATE_RECEIPT_LINE',
          'A receipt line appears twice in the invoice',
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
      if (line.quantity.isZero() || line.quantity.isNegative()) {
        return failWith('PURCHASING.INVALID_QUANTITY', 'An invoiced quantity must be positive', {
          goodsReceiptLineId: line.goodsReceiptLineId,
        });
      }
      const outstanding = input.receipt.outstandingToInvoice(receiptLine);
      if (line.quantity.compare(outstanding) > 0) {
        return failWith(
          'PURCHASING.OVER_INVOICE',
          'Invoiced quantity cannot exceed what is still uninvoiced',
          {
            goodsReceiptLineId: line.goodsReceiptLineId,
            itemId: receiptLine.itemId,
            outstanding: outstanding.toStorageString(),
            requested: line.quantity.toStorageString(),
          },
        );
      }
      if (line.unitPrice.currency !== receipt.currency) {
        return failWith('PURCHASING.CURRENCY_MISMATCH', 'The invoice mixes currencies', {
          expected: receipt.currency,
          received: line.unitPrice.currency,
        });
      }

      const amounts = lineAmounts(line.quantity, line.unitPrice, line.taxRate);
      if (!amounts.ok) {
        return amounts;
      }
      // What the receipt already booked for these quantities.
      const accruedNet = receiptLine.unitPrice.mulByQuantity(line.quantity);
      const accruedTax = taxOn(accruedNet, receiptLine.taxRate);

      lines.push({
        id: line.id,
        purchaseInvoiceId: input.id,
        lineNo: index + 1,
        goodsReceiptLineId: receiptLine.id,
        purchaseOrderLineId: receiptLine.purchaseOrderLineId,
        itemId: receiptLine.itemId,
        quantity: line.quantity,
        unitPrice: line.unitPrice,
        taxRate: line.taxRate,
        netAmount: amounts.value.net,
        taxAmount: amounts.value.tax,
        grossAmount: amounts.value.gross,
        accruedNetAmount: accruedNet,
        accruedTaxAmount: accruedTax,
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
      new PurchaseInvoice({
        id: input.id,
        companyId: input.companyId,
        docNo: input.docNo,
        goodsReceiptId: receipt.id,
        purchaseOrderId: receipt.purchaseOrderId,
        supplierPartyId: receipt.supplierPartyId,
        invoiceDate: input.invoiceDate,
        dueDate: input.dueDate,
        status: 'draft',
        currency: receipt.currency,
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
   * Posting it reverses the original's journal entry, removes the open item it
   * opened and gives the invoiced quantities back to the receipt.
   */
  static createReversal(
    original: PurchaseInvoice,
    input: CreatePurchaseInvoiceReversalInput,
  ): Result<PurchaseInvoice> {
    const props = original.snapshot;
    if (props.status !== 'posted') {
      return failWith('PURCHASING.INVOICE_NOT_POSTED', 'Only a posted invoice can be reversed', {
        status: props.status,
      });
    }
    if (props.reversalOfId !== null) {
      return failWith('PURCHASING.REVERSAL_OF_REVERSAL', 'A reversing invoice cannot be reversed');
    }
    if (!isBusinessDate(input.invoiceDate)) {
      return failWith('PURCHASING.INVALID_INVOICE_DATE', 'Use a real YYYY-MM-DD invoice date', {
        invoiceDate: input.invoiceDate,
      });
    }
    const note = input.note?.trim() || null;
    if (note !== null && note.length > NOTE_MAX_LENGTH) {
      return failWith('PURCHASING.INVALID_NOTE', 'A note is at most 200 characters');
    }
    if (input.lineIds.length !== props.lines.length) {
      return failWith('PURCHASING.INVALID_LINE_COUNT', 'Every original line needs a reversal line');
    }

    const lines: PurchaseInvoiceLineProps[] = props.lines.map((line, index) => ({
      ...line,
      id: input.lineIds[index] as string,
      purchaseInvoiceId: input.id,
    }));

    return ok(
      new PurchaseInvoice({
        id: input.id,
        companyId: props.companyId,
        docNo: input.docNo,
        goodsReceiptId: props.goodsReceiptId,
        purchaseOrderId: props.purchaseOrderId,
        supplierPartyId: props.supplierPartyId,
        invoiceDate: input.invoiceDate,
        dueDate: props.dueDate,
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

  submit(input: InvoiceInput): Result<PurchaseInvoice> {
    return this.moveTo('submitted', input);
  }

  approve(input: InvoiceInput): Result<PurchaseInvoice> {
    return this.moveTo('approved', input);
  }

  /** Marks the invoice posted; the caller has already written ledger and payables. */
  post(input: InvoiceInput): Result<PurchaseInvoice> {
    const moved = this.moveTo('posted', input);
    if (!moved.ok) {
      return moved;
    }
    return ok(
      new PurchaseInvoice({
        ...moved.value.snapshot,
        postedAt: input.now,
        postedBy: input.actorId,
      }),
    );
  }

  cancel(input: InvoiceInput): Result<PurchaseInvoice> {
    return this.moveTo('cancelled', input);
  }

  /** Net and tax the receipt accrued for the lines this invoice covers. */
  accruedTotals(): { readonly net: Money; readonly tax: Money } {
    let net = Money.zero(this.props.currency);
    let tax = Money.zero(this.props.currency);
    for (const line of this.props.lines) {
      net = net.add(line.accruedNetAmount);
      tax = tax.add(line.accruedTaxAmount);
    }
    return { net, tax };
  }

  /** Marks the original reversed once its reversal has posted. */
  markReversed(input: InvoiceInput): Result<PurchaseInvoice> {
    return this.moveTo('reversed', input);
  }

  private moveTo(to: DocumentStatus, input: InvoiceInput): Result<PurchaseInvoice> {
    const next: Result<TransitionOutcome> = requireTransition(
      this.props,
      to,
      input,
      'purchase invoice',
    );
    if (!next.ok) {
      return next;
    }
    return ok(
      new PurchaseInvoice({
        ...this.props,
        status: next.value.status,
        updatedAt: next.value.updatedAt,
        updatedBy: next.value.updatedBy,
        version: next.value.version,
      }),
    );
  }

  get snapshot(): Readonly<PurchaseInvoiceProps> {
    return this.props;
  }
}

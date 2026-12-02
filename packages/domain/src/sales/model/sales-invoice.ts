import type { Result } from '@wistally/kernel';
import { type Money, type Quantity, failWith, isBusinessDate, ok } from '@wistally/kernel';

import { lineAmounts, sumLineAmounts } from '../../platform/model/amounts.js';
import {
  type DocumentStatus,
  type TransitionOutcome,
  requireTransition,
} from '../../platform/model/document-status.js';
import type { Delivery } from './delivery.js';

const MAX_LINES = 200;
const NOTE_MAX_LENGTH = 200;

export interface SalesInvoiceLineProps {
  readonly id: string;
  readonly salesInvoiceId: string;
  readonly lineNo: number;
  readonly deliveryLineId: string;
  readonly salesOrderLineId: string;
  readonly itemId: string;
  readonly quantity: Quantity;
  /** The price this invoice charges, tax exclusive. May differ from the delivery. */
  readonly unitPrice: Money;
  readonly taxRate: Quantity;
  readonly netAmount: Money;
  readonly taxAmount: Money;
  readonly grossAmount: Money;
}

export interface SalesInvoiceProps {
  readonly id: string;
  readonly companyId: string;
  readonly docNo: string;
  readonly deliveryId: string;
  readonly salesOrderId: string;
  readonly customerPartyId: string;
  readonly invoiceDate: string;
  /** The invoice date plus the customer's payment terms. */
  readonly dueDate: string;
  readonly status: DocumentStatus;
  readonly currency: string;
  readonly netAmount: Money;
  readonly taxAmount: Money;
  readonly grossAmount: Money;
  readonly note: string | null;
  readonly lines: readonly SalesInvoiceLineProps[];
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

export interface CreateSalesInvoiceLineInput {
  readonly id: string;
  readonly deliveryLineId: string;
  readonly quantity: Quantity;
  /** Tax exclusive, in the delivery's currency. */
  readonly unitPrice: Money;
  readonly taxRate: Quantity;
}

export interface CreateSalesInvoiceInput {
  readonly id: string;
  readonly companyId: string;
  readonly docNo: string;
  /** The posted delivery being invoiced, with its invoiced quantities. */
  readonly delivery: Delivery;
  readonly invoiceDate: string;
  readonly dueDate: string;
  readonly note: string | null;
  readonly lines: readonly CreateSalesInvoiceLineInput[];
  readonly actorId: string;
  readonly now: Date;
}

export interface CreateSalesInvoiceReversalInput {
  readonly id: string;
  readonly docNo: string;
  readonly invoiceDate: string;
  readonly note: string | null;
  readonly lineIds: readonly string[];
  readonly actorId: string;
  readonly now: Date;
}

interface InvoiceInput {
  readonly actorId: string;
  readonly now: Date;
}

/**
 * A customer's invoice for goods that were delivered.
 *
 * Each line draws on one delivery line and can never exceed what is still
 * uninvoiced there. The price may differ from the delivery's — a discount is
 * revenue, not inventory: the cost was booked when the goods shipped
 * (`docs/03 §5.3` rule 4), so the invoice posts rule 5 only.
 */
export class SalesInvoice {
  private constructor(private readonly props: SalesInvoiceProps) {}

  static rehydrate(props: SalesInvoiceProps): SalesInvoice {
    return new SalesInvoice(props);
  }

  static create(input: CreateSalesInvoiceInput): Result<SalesInvoice> {
    const delivery = input.delivery.snapshot;
    if (delivery.status !== 'posted') {
      return failWith('SALES.DELIVERY_NOT_POSTED', 'Only a posted delivery can be invoiced', {
        status: delivery.status,
      });
    }
    if (delivery.companyId !== input.companyId) {
      return failWith('SALES.DELIVERY_NOT_FOUND', 'Delivery not found');
    }
    if (!isBusinessDate(input.invoiceDate)) {
      return failWith('SALES.INVALID_INVOICE_DATE', 'Use a real YYYY-MM-DD invoice date', {
        invoiceDate: input.invoiceDate,
      });
    }
    if (!isBusinessDate(input.dueDate)) {
      return failWith('SALES.INVALID_DUE_DATE', 'Use a real YYYY-MM-DD due date', {
        dueDate: input.dueDate,
      });
    }
    if (input.dueDate < input.invoiceDate) {
      return failWith('SALES.INVALID_DUE_DATE', 'A due date cannot be before the invoice date', {
        invoiceDate: input.invoiceDate,
        dueDate: input.dueDate,
      });
    }
    const note = input.note?.trim() || null;
    if (note !== null && note.length > NOTE_MAX_LENGTH) {
      return failWith('SALES.INVALID_NOTE', 'A note is at most 200 characters');
    }
    if (input.lines.length === 0) {
      return failWith('SALES.INVOICE_EMPTY', 'An invoice needs at least one line');
    }
    if (input.lines.length > MAX_LINES) {
      return failWith('SALES.INVOICE_TOO_LARGE', `An invoice holds at most ${MAX_LINES} lines`);
    }

    const seen = new Set<string>();
    const lines: SalesInvoiceLineProps[] = [];
    for (const [index, line] of input.lines.entries()) {
      if (seen.has(line.deliveryLineId)) {
        return failWith(
          'SALES.DUPLICATE_DELIVERY_LINE',
          'A delivery line appears twice in the invoice',
          { deliveryLineId: line.deliveryLineId },
        );
      }
      seen.add(line.deliveryLineId);

      const deliveryLine = input.delivery.lineById(line.deliveryLineId);
      if (!deliveryLine) {
        return failWith('SALES.DELIVERY_LINE_NOT_FOUND', 'That line is not on this delivery', {
          deliveryLineId: line.deliveryLineId,
        });
      }
      if (line.quantity.isZero() || line.quantity.isNegative()) {
        return failWith('SALES.INVALID_QUANTITY', 'An invoiced quantity must be positive', {
          deliveryLineId: line.deliveryLineId,
        });
      }
      const outstanding = input.delivery.outstandingToInvoice(deliveryLine);
      if (line.quantity.compare(outstanding) > 0) {
        return failWith(
          'SALES.OVER_INVOICE',
          'Invoiced quantity cannot exceed what is still uninvoiced',
          {
            deliveryLineId: line.deliveryLineId,
            itemId: deliveryLine.itemId,
            outstanding: outstanding.toStorageString(),
            requested: line.quantity.toStorageString(),
          },
        );
      }
      if (line.unitPrice.currency !== delivery.currency) {
        return failWith('SALES.CURRENCY_MISMATCH', 'The invoice mixes currencies', {
          expected: delivery.currency,
          received: line.unitPrice.currency,
        });
      }

      const amounts = lineAmounts(line.quantity, line.unitPrice, line.taxRate);
      if (!amounts.ok) {
        return amounts;
      }
      lines.push({
        id: line.id,
        salesInvoiceId: input.id,
        lineNo: index + 1,
        deliveryLineId: deliveryLine.id,
        salesOrderLineId: deliveryLine.salesOrderLineId,
        itemId: deliveryLine.itemId,
        quantity: line.quantity,
        unitPrice: line.unitPrice,
        taxRate: line.taxRate,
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
      delivery.currency,
    );

    return ok(
      new SalesInvoice({
        id: input.id,
        companyId: input.companyId,
        docNo: input.docNo,
        deliveryId: delivery.id,
        salesOrderId: delivery.salesOrderId,
        customerPartyId: delivery.customerPartyId,
        invoiceDate: input.invoiceDate,
        dueDate: input.dueDate,
        status: 'draft',
        currency: delivery.currency,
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
   * Posting it reverses the original's journal entry, removes the receivable it
   * opened and gives the invoiced quantities back to the delivery.
   */
  static createReversal(
    original: SalesInvoice,
    input: CreateSalesInvoiceReversalInput,
  ): Result<SalesInvoice> {
    const props = original.snapshot;
    if (props.status !== 'posted') {
      return failWith('SALES.INVOICE_NOT_POSTED', 'Only a posted invoice can be reversed', {
        status: props.status,
      });
    }
    if (props.reversalOfId !== null) {
      return failWith('SALES.REVERSAL_OF_REVERSAL', 'A reversing invoice cannot be reversed');
    }
    if (!isBusinessDate(input.invoiceDate)) {
      return failWith('SALES.INVALID_INVOICE_DATE', 'Use a real YYYY-MM-DD invoice date', {
        invoiceDate: input.invoiceDate,
      });
    }
    const note = input.note?.trim() || null;
    if (note !== null && note.length > NOTE_MAX_LENGTH) {
      return failWith('SALES.INVALID_NOTE', 'A note is at most 200 characters');
    }
    if (input.lineIds.length !== props.lines.length) {
      return failWith('SALES.INVALID_LINE_COUNT', 'Every original line needs a reversal line');
    }

    const lines: SalesInvoiceLineProps[] = props.lines.map((line, index) => ({
      ...line,
      id: input.lineIds[index] as string,
      salesInvoiceId: input.id,
    }));

    return ok(
      new SalesInvoice({
        id: input.id,
        companyId: props.companyId,
        docNo: input.docNo,
        deliveryId: props.deliveryId,
        salesOrderId: props.salesOrderId,
        customerPartyId: props.customerPartyId,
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

  submit(input: InvoiceInput): Result<SalesInvoice> {
    return this.moveTo('submitted', input);
  }

  approve(input: InvoiceInput): Result<SalesInvoice> {
    return this.moveTo('approved', input);
  }

  /** Marks the invoice posted; the caller has already written ledger and receivables. */
  post(input: InvoiceInput): Result<SalesInvoice> {
    const moved = this.moveTo('posted', input);
    if (!moved.ok) {
      return moved;
    }
    return ok(
      new SalesInvoice({
        ...moved.value.snapshot,
        postedAt: input.now,
        postedBy: input.actorId,
      }),
    );
  }

  cancel(input: InvoiceInput): Result<SalesInvoice> {
    return this.moveTo('cancelled', input);
  }

  /** Marks the original reversed once its reversal has posted. */
  markReversed(input: InvoiceInput): Result<SalesInvoice> {
    return this.moveTo('reversed', input);
  }

  private moveTo(to: DocumentStatus, input: InvoiceInput): Result<SalesInvoice> {
    const next: Result<TransitionOutcome> = requireTransition(
      this.props,
      to,
      input,
      'sales invoice',
      'SALES',
    );
    if (!next.ok) {
      return next;
    }
    return ok(
      new SalesInvoice({
        ...this.props,
        status: next.value.status,
        updatedAt: next.value.updatedAt,
        updatedBy: next.value.updatedBy,
        version: next.value.version,
      }),
    );
  }

  get snapshot(): Readonly<SalesInvoiceProps> {
    return this.props;
  }
}

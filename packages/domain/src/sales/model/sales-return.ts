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

export interface SalesReturnLineProps {
  readonly id: string;
  readonly salesReturnId: string;
  readonly lineNo: number;
  readonly deliveryLineId: string;
  readonly salesOrderLineId: string;
  readonly itemId: string;
  readonly quantity: Quantity;
  /** The delivery's tax-exclusive price; a return credits it back. */
  readonly unitPrice: Money;
  readonly taxRate: Quantity;
  readonly netAmount: Money;
  readonly taxAmount: Money;
  readonly grossAmount: Money;
}

export interface SalesReturnProps {
  readonly id: string;
  readonly companyId: string;
  readonly docNo: string;
  readonly deliveryId: string;
  readonly salesOrderId: string;
  readonly customerPartyId: string;
  readonly warehouseId: string;
  readonly returnDate: string;
  readonly status: DocumentStatus;
  readonly currency: string;
  readonly netAmount: Money;
  readonly taxAmount: Money;
  readonly grossAmount: Money;
  readonly note: string | null;
  readonly lines: readonly SalesReturnLineProps[];
  readonly postedAt: Date | null;
  readonly postedBy: string | null;
  readonly createdAt: Date;
  readonly createdBy: string;
  readonly updatedAt: Date;
  readonly updatedBy: string;
  readonly version: number;
}

export interface CreateSalesReturnLineInput {
  readonly id: string;
  readonly deliveryLineId: string;
  readonly quantity: Quantity;
}

export interface CreateSalesReturnInput {
  readonly id: string;
  readonly companyId: string;
  readonly docNo: string;
  /** The posted, invoiced delivery the goods went out on. */
  readonly delivery: Delivery;
  readonly returnDate: string;
  readonly note: string | null;
  readonly lines: readonly CreateSalesReturnLineInput[];
  readonly actorId: string;
  readonly now: Date;
}

interface ReturnInput {
  readonly actorId: string;
  readonly now: Date;
}

/**
 * Goods coming back from a customer.
 *
 * A return draws on a posted delivery, limited to what was invoiced and not
 * already returned: posting reverses the revenue and output tax the invoice
 * recognized, credits the receivable, and puts the stock back at the cost the
 * delivery issued it at (rules 6 and 6b of `docs/03 §5.3`). Uninvoiced
 * deliveries are corrected by reversing the delivery as a whole instead.
 */
export class SalesReturn {
  private constructor(private readonly props: SalesReturnProps) {}

  static rehydrate(props: SalesReturnProps): SalesReturn {
    return new SalesReturn(props);
  }

  static create(input: CreateSalesReturnInput): Result<SalesReturn> {
    const delivery = input.delivery.snapshot;
    if (delivery.status !== 'posted') {
      return failWith('SALES.DELIVERY_NOT_POSTED', 'Only a posted delivery can be returned', {
        status: delivery.status,
      });
    }
    if (delivery.companyId !== input.companyId) {
      return failWith('SALES.DELIVERY_NOT_FOUND', 'Delivery not found');
    }
    if (!isBusinessDate(input.returnDate)) {
      return failWith('SALES.INVALID_RETURN_DATE', 'Use a real YYYY-MM-DD return date', {
        returnDate: input.returnDate,
      });
    }
    const note = input.note?.trim() || null;
    if (note !== null && note.length > NOTE_MAX_LENGTH) {
      return failWith('SALES.INVALID_NOTE', 'A note is at most 200 characters');
    }
    if (input.lines.length === 0) {
      return failWith('SALES.RETURN_EMPTY', 'A return needs at least one line');
    }
    if (input.lines.length > MAX_LINES) {
      return failWith('SALES.RETURN_TOO_LARGE', `A return holds at most ${MAX_LINES} lines`);
    }

    const seen = new Set<string>();
    const lines: SalesReturnLineProps[] = [];
    for (const [index, line] of input.lines.entries()) {
      if (seen.has(line.deliveryLineId)) {
        return failWith(
          'SALES.DUPLICATE_DELIVERY_LINE',
          'A delivery line appears twice in the return',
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
      const returnable = input.delivery.outstandingToReturn(deliveryLine);
      if (line.quantity.isZero() || line.quantity.isNegative()) {
        return failWith('SALES.INVALID_QUANTITY', 'A returned quantity must be positive', {
          deliveryLineId: line.deliveryLineId,
        });
      }
      if (line.quantity.compare(returnable) > 0) {
        return failWith(
          'SALES.OVER_RETURN',
          'Returned quantity cannot exceed what is invoiced and not already returned',
          {
            deliveryLineId: line.deliveryLineId,
            itemId: deliveryLine.itemId,
            returnable: returnable.toStorageString(),
            requested: line.quantity.toStorageString(),
          },
        );
      }

      const amounts = lineAmounts(line.quantity, deliveryLine.unitPrice, deliveryLine.taxRate);
      if (!amounts.ok) {
        return amounts;
      }
      lines.push({
        id: line.id,
        salesReturnId: input.id,
        lineNo: index + 1,
        deliveryLineId: deliveryLine.id,
        salesOrderLineId: deliveryLine.salesOrderLineId,
        itemId: deliveryLine.itemId,
        quantity: line.quantity,
        unitPrice: deliveryLine.unitPrice,
        taxRate: deliveryLine.taxRate,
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
      new SalesReturn({
        id: input.id,
        companyId: input.companyId,
        docNo: input.docNo,
        deliveryId: delivery.id,
        salesOrderId: delivery.salesOrderId,
        customerPartyId: delivery.customerPartyId,
        warehouseId: delivery.warehouseId,
        returnDate: input.returnDate,
        status: 'draft',
        currency: delivery.currency,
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

  submit(input: ReturnInput): Result<SalesReturn> {
    return this.moveTo('submitted', input);
  }

  approve(input: ReturnInput): Result<SalesReturn> {
    return this.moveTo('approved', input);
  }

  /** Marks the return posted; the caller has already written stock and ledger. */
  post(input: ReturnInput): Result<SalesReturn> {
    const moved = this.moveTo('posted', input);
    if (!moved.ok) {
      return moved;
    }
    return ok(
      new SalesReturn({ ...moved.value.snapshot, postedAt: input.now, postedBy: input.actorId }),
    );
  }

  cancel(input: ReturnInput): Result<SalesReturn> {
    return this.moveTo('cancelled', input);
  }

  lineById(lineId: string): SalesReturnLineProps | null {
    return this.props.lines.find((line) => line.id === lineId) ?? null;
  }

  private moveTo(to: DocumentStatus, input: ReturnInput): Result<SalesReturn> {
    const next: Result<TransitionOutcome> = requireTransition(
      this.props,
      to,
      input,
      'sales return',
      'SALES',
    );
    if (!next.ok) {
      return next;
    }
    return ok(
      new SalesReturn({
        ...this.props,
        status: next.value.status,
        updatedAt: next.value.updatedAt,
        updatedBy: next.value.updatedBy,
        version: next.value.version,
      }),
    );
  }

  get snapshot(): Readonly<SalesReturnProps> {
    return this.props;
  }
}

import type { Result } from '@wistally/kernel';
import { Money, Quantity, failWith, isBusinessDate, ok } from '@wistally/kernel';

import { lineAmounts, sumLineAmounts } from '../../platform/model/amounts.js';
import {
  type DocumentStatus,
  type TransitionOutcome,
  requireTransition,
} from '../../platform/model/document-status.js';
import type { SalesOrder } from './sales-order.js';

const MAX_LINES = 200;
const NOTE_MAX_LENGTH = 200;

export interface DeliveryLineProps {
  readonly id: string;
  readonly deliveryId: string;
  readonly salesOrderLineId: string;
  readonly lineNo: number;
  readonly itemId: string;
  readonly quantity: Quantity;
  /** Snapshot of the order line's tax-exclusive price at the moment of delivery. */
  readonly unitPrice: Money;
  readonly taxRate: Quantity;
  readonly netAmount: Money;
  readonly taxAmount: Money;
  readonly grossAmount: Money;
  /** The moving average the goods left at; null until the delivery posts. */
  readonly unitCost: Money | null;
  /** Issue value of this line; null until the delivery posts. */
  readonly costAmount: Money | null;
  /** How much of this line has already been invoiced. Materialized for checks. */
  readonly invoicedQuantity: Quantity;
  /** How much of this line has already been returned. Materialized for checks. */
  readonly returnedQuantity: Quantity;
}

export interface DeliveryProps {
  readonly id: string;
  readonly companyId: string;
  readonly docNo: string;
  readonly salesOrderId: string;
  readonly customerPartyId: string;
  readonly warehouseId: string;
  readonly deliveryDate: string;
  readonly status: DocumentStatus;
  readonly currency: string;
  readonly netAmount: Money;
  readonly taxAmount: Money;
  readonly grossAmount: Money;
  /** Total issue value of the goods; null until the delivery posts. */
  readonly costAmount: Money | null;
  readonly note: string | null;
  readonly lines: readonly DeliveryLineProps[];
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

export interface CreateDeliveryLineInput {
  readonly id: string;
  readonly salesOrderLineId: string;
  readonly quantity: Quantity;
}

export interface CreateDeliveryInput {
  readonly id: string;
  readonly companyId: string;
  readonly docNo: string;
  /** The order this delivery draws from, with its remaining quantities. */
  readonly order: SalesOrder;
  readonly deliveryDate: string;
  readonly note: string | null;
  readonly lines: readonly CreateDeliveryLineInput[];
  readonly actorId: string;
  readonly now: Date;
}

export interface DeliveryCost {
  readonly lineId: string;
  readonly unitCost: Money;
  readonly costAmount: Money;
}

export interface InvoicedQuantity {
  readonly lineId: string;
  readonly quantity: Quantity;
}

export interface CreateDeliveryReversalInput {
  readonly id: string;
  readonly docNo: string;
  readonly deliveryDate: string;
  readonly note: string | null;
  readonly lineIds: readonly string[];
  readonly actorId: string;
  readonly now: Date;
}

interface DeliveryInput {
  readonly actorId: string;
  readonly now: Date;
}

/**
 * Goods leaving against an approved sales order.
 *
 * Creating a delivery snapshots the order's prices, so a later price change on
 * the order cannot restate what already went out. Posting is the only step
 * with stock and ledger effects; it values the goods at the moving average and
 * records that cost on the lines before the document is marked posted.
 */
export class Delivery {
  private constructor(private readonly props: DeliveryProps) {}

  static rehydrate(props: DeliveryProps): Delivery {
    return new Delivery(props);
  }

  static create(input: CreateDeliveryInput): Result<Delivery> {
    const order = input.order.snapshot;
    if (order.status !== 'approved') {
      return failWith(
        'SALES.ORDER_NOT_APPROVED',
        'Goods can only be delivered against an approved order',
        { status: order.status },
      );
    }
    if (order.companyId !== input.companyId) {
      return failWith('SALES.ORDER_NOT_FOUND', 'Sales order not found');
    }
    if (!isBusinessDate(input.deliveryDate)) {
      return failWith('SALES.INVALID_DELIVERY_DATE', 'Use a real YYYY-MM-DD delivery date', {
        deliveryDate: input.deliveryDate,
      });
    }
    const note = input.note?.trim() || null;
    if (note !== null && note.length > NOTE_MAX_LENGTH) {
      return failWith('SALES.INVALID_NOTE', 'A note is at most 200 characters');
    }
    if (input.lines.length === 0) {
      return failWith('SALES.DELIVERY_EMPTY', 'A delivery needs at least one line');
    }
    if (input.lines.length > MAX_LINES) {
      return failWith('SALES.DELIVERY_TOO_LARGE', `A delivery holds at most ${MAX_LINES} lines`);
    }

    const seen = new Set<string>();
    const lines: DeliveryLineProps[] = [];
    for (const [index, line] of input.lines.entries()) {
      if (seen.has(line.salesOrderLineId)) {
        return failWith(
          'SALES.DUPLICATE_ORDER_LINE',
          'An order line appears twice in the delivery',
          { salesOrderLineId: line.salesOrderLineId },
        );
      }
      seen.add(line.salesOrderLineId);

      const orderLine = input.order.lineById(line.salesOrderLineId);
      if (!orderLine) {
        return failWith('SALES.ORDER_LINE_NOT_FOUND', 'That line is not on this sales order', {
          salesOrderLineId: line.salesOrderLineId,
        });
      }
      if (line.quantity.isZero() || line.quantity.isNegative()) {
        return failWith('SALES.INVALID_QUANTITY', 'A delivered quantity must be positive', {
          salesOrderLineId: line.salesOrderLineId,
        });
      }
      const remaining = input.order.remainingQuantity(orderLine);
      if (line.quantity.compare(remaining) > 0) {
        return failWith(
          'SALES.OVER_DELIVERY',
          'Delivered quantity cannot exceed what is still outstanding',
          {
            salesOrderLineId: line.salesOrderLineId,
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
        deliveryId: input.id,
        salesOrderLineId: orderLine.id,
        lineNo: index + 1,
        itemId: orderLine.itemId,
        quantity: line.quantity,
        unitPrice: orderLine.unitPrice,
        taxRate: orderLine.taxRate,
        netAmount: amounts.value.net,
        taxAmount: amounts.value.tax,
        grossAmount: amounts.value.gross,
        unitCost: null,
        costAmount: null,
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
      new Delivery({
        id: input.id,
        companyId: input.companyId,
        docNo: input.docNo,
        salesOrderId: order.id,
        customerPartyId: order.customerPartyId,
        warehouseId: order.warehouseId,
        deliveryDate: input.deliveryDate,
        status: 'draft',
        currency: order.currency,
        netAmount: totals.net,
        taxAmount: totals.tax,
        grossAmount: totals.gross,
        costAmount: null,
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
   * The reversal copies the original's lines and quantities: posting it puts
   * those quantities back into stock at the original cost and reverses the
   * cost-of-sales entry. It runs the ordinary state machine, so it is approved
   * before it can post, and a delivery can be reversed only once.
   */
  static createReversal(original: Delivery, input: CreateDeliveryReversalInput): Result<Delivery> {
    const props = original.snapshot;
    if (props.status !== 'posted') {
      return failWith('SALES.DELIVERY_NOT_POSTED', 'Only a posted delivery can be reversed', {
        status: props.status,
      });
    }
    if (props.reversalOfId !== null) {
      return failWith('SALES.REVERSAL_OF_REVERSAL', 'A reversing delivery cannot be reversed');
    }
    if (!isBusinessDate(input.deliveryDate)) {
      return failWith('SALES.INVALID_DELIVERY_DATE', 'Use a real YYYY-MM-DD delivery date', {
        deliveryDate: input.deliveryDate,
      });
    }
    const note = input.note?.trim() || null;
    if (note !== null && note.length > NOTE_MAX_LENGTH) {
      return failWith('SALES.INVALID_NOTE', 'A note is at most 200 characters');
    }
    if (input.lineIds.length !== props.lines.length) {
      return failWith('SALES.INVALID_LINE_COUNT', 'Every original line needs a reversal line');
    }

    const lines: DeliveryLineProps[] = props.lines.map((line, index) => ({
      ...line,
      id: input.lineIds[index] as string,
      deliveryId: input.id,
      unitCost: null,
      costAmount: null,
      invoicedQuantity: Quantity.zero(),
      returnedQuantity: Quantity.zero(),
    }));

    return ok(
      new Delivery({
        id: input.id,
        companyId: props.companyId,
        docNo: input.docNo,
        salesOrderId: props.salesOrderId,
        customerPartyId: props.customerPartyId,
        warehouseId: props.warehouseId,
        deliveryDate: input.deliveryDate,
        status: 'draft',
        currency: props.currency,
        netAmount: props.netAmount,
        taxAmount: props.taxAmount,
        grossAmount: props.grossAmount,
        costAmount: null,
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

  submit(input: DeliveryInput): Result<Delivery> {
    return this.moveTo('submitted', input);
  }

  approve(input: DeliveryInput): Result<Delivery> {
    return this.moveTo('approved', input);
  }

  /**
   * Marks the delivery posted with the issue cost its stock movements produced.
   *
   * Posting computes the moving average while the balance is locked, so the
   * cost is only known then. Recording it and moving the status are one write:
   * a posted delivery always carries its cost, and the version the caller
   * guards against is the one it loaded.
   */
  post(costs: readonly DeliveryCost[], input: DeliveryInput): Result<Delivery> {
    if (this.props.status !== 'approved') {
      return failWith('SALES.DELIVERY_NOT_APPROVED', 'Only an approved delivery can post', {
        status: this.props.status,
      });
    }
    const byLine = new Map(costs.map((cost) => [cost.lineId, cost]));
    if (byLine.size !== this.props.lines.length) {
      return failWith('SALES.INVALID_LINE_COUNT', 'Every delivery line needs its cost');
    }

    let total = Money.zero(this.props.currency);
    const lines: DeliveryLineProps[] = [];
    for (const line of this.props.lines) {
      const cost = byLine.get(line.id);
      if (!cost) {
        return failWith('SALES.INVALID_LINE_COUNT', 'Every delivery line needs its cost', {
          lineId: line.id,
        });
      }
      if (
        cost.unitCost.isNegative() ||
        cost.costAmount.isNegative() ||
        cost.unitCost.currency !== this.props.currency ||
        cost.costAmount.currency !== this.props.currency
      ) {
        return failWith('SALES.INVALID_COST', 'The issue cost is out of range', {
          lineId: line.id,
        });
      }
      total = total.add(cost.costAmount);
      lines.push({ ...line, unitCost: cost.unitCost, costAmount: cost.costAmount });
    }

    const costed = new Delivery({ ...this.props, lines, costAmount: total });
    const moved = costed.moveTo('posted', input);
    if (!moved.ok) {
      return moved;
    }
    return ok(
      new Delivery({
        ...moved.value.snapshot,
        postedAt: input.now,
        postedBy: input.actorId,
      }),
    );
  }

  cancel(input: DeliveryInput): Result<Delivery> {
    return this.moveTo('cancelled', input);
  }

  /** Marks the original reversed once its reversal has posted. */
  markReversed(input: DeliveryInput): Result<Delivery> {
    return this.moveTo('reversed', input);
  }

  /**
   * Adds invoiced quantities to the lines, refusing anything beyond what was
   * delivered. The caller holds the delivery row lock for the whole posting.
   */
  recordInvoice(invoices: readonly InvoicedQuantity[], input: DeliveryInput): Result<Delivery> {
    if (this.props.status !== 'posted') {
      return failWith('SALES.DELIVERY_NOT_POSTED', 'Only a posted delivery can be invoiced', {
        status: this.props.status,
      });
    }

    const byLine = new Map<string, Quantity>();
    for (const invoice of invoices) {
      if (invoice.quantity.isZero() || invoice.quantity.isNegative()) {
        return failWith('SALES.INVALID_QUANTITY', 'An invoiced quantity must be positive');
      }
      if (!this.props.lines.some((line) => line.id === invoice.lineId)) {
        return failWith('SALES.DELIVERY_LINE_NOT_FOUND', 'That line is not on this delivery', {
          lineId: invoice.lineId,
        });
      }
      byLine.set(
        invoice.lineId,
        (byLine.get(invoice.lineId) ?? Quantity.zero()).add(invoice.quantity),
      );
    }

    const lines: DeliveryLineProps[] = [];
    for (const line of this.props.lines) {
      const extra = byLine.get(line.id);
      if (extra === undefined) {
        lines.push(line);
        continue;
      }
      const invoiced = line.invoicedQuantity.add(extra);
      if (invoiced.compare(line.quantity) > 0) {
        return failWith(
          'SALES.OVER_INVOICE',
          'Invoiced quantity cannot exceed the delivered quantity',
          {
            lineId: line.id,
            itemId: line.itemId,
            delivered: line.quantity.toStorageString(),
            alreadyInvoiced: line.invoicedQuantity.toStorageString(),
            requested: extra.toStorageString(),
          },
        );
      }
      lines.push({ ...line, invoicedQuantity: invoiced });
    }

    return ok(
      new Delivery({
        ...this.props,
        lines,
        updatedAt: input.now,
        updatedBy: input.actorId,
        version: this.props.version + 1,
      }),
    );
  }

  /** Delivered minus already invoiced. Never negative. */
  outstandingToInvoice(line: DeliveryLineProps): Quantity {
    const remaining = line.quantity.sub(line.invoicedQuantity);
    return remaining.isNegative() ? Quantity.zero() : remaining;
  }

  /**
   * Adds returned quantities to the lines when a customer sends goods back.
   *
   * A return draws on what was invoiced and not already returned: rule 6
   * reverses revenue the invoice recognized, so an uninvoiced delivery is
   * corrected by reversing the delivery as a whole instead. The caller holds
   * the delivery row lock for the whole posting.
   */
  recordReturn(returns: readonly InvoicedQuantity[], input: DeliveryInput): Result<Delivery> {
    if (this.props.status !== 'posted') {
      return failWith('SALES.DELIVERY_NOT_POSTED', 'Only a posted delivery can be returned', {
        status: this.props.status,
      });
    }

    const byLine = new Map<string, Quantity>();
    for (const entry of returns) {
      if (entry.quantity.isZero() || entry.quantity.isNegative()) {
        return failWith('SALES.INVALID_QUANTITY', 'A returned quantity must be positive');
      }
      if (!this.props.lines.some((line) => line.id === entry.lineId)) {
        return failWith('SALES.DELIVERY_LINE_NOT_FOUND', 'That line is not on this delivery', {
          lineId: entry.lineId,
        });
      }
      byLine.set(entry.lineId, (byLine.get(entry.lineId) ?? Quantity.zero()).add(entry.quantity));
    }

    const lines: DeliveryLineProps[] = [];
    for (const line of this.props.lines) {
      const extra = byLine.get(line.id);
      if (extra === undefined) {
        lines.push(line);
        continue;
      }
      const returnable = this.outstandingToReturn(line);
      if (extra.compare(returnable) > 0) {
        return failWith(
          'SALES.OVER_RETURN',
          'Returned quantity cannot exceed what is invoiced and not already returned',
          {
            lineId: line.id,
            itemId: line.itemId,
            returnable: returnable.toStorageString(),
            requested: extra.toStorageString(),
          },
        );
      }
      lines.push({ ...line, returnedQuantity: line.returnedQuantity.add(extra) });
    }

    return ok(
      new Delivery({
        ...this.props,
        lines,
        updatedAt: input.now,
        updatedBy: input.actorId,
        version: this.props.version + 1,
      }),
    );
  }

  /** Invoiced minus already returned. Never negative. */
  outstandingToReturn(line: DeliveryLineProps): Quantity {
    const remaining = line.invoicedQuantity.sub(line.returnedQuantity);
    return remaining.isNegative() ? Quantity.zero() : remaining;
  }

  /**
   * Takes invoiced quantities back off the lines when an invoice is reversed,
   * so the same goods can be invoiced again.
   */
  releaseInvoice(invoices: readonly InvoicedQuantity[], input: DeliveryInput): Result<Delivery> {
    const byLine = new Map<string, Quantity>();
    for (const invoice of invoices) {
      if (!this.props.lines.some((line) => line.id === invoice.lineId)) {
        return failWith('SALES.DELIVERY_LINE_NOT_FOUND', 'That line is not on this delivery', {
          lineId: invoice.lineId,
        });
      }
      byLine.set(
        invoice.lineId,
        (byLine.get(invoice.lineId) ?? Quantity.zero()).add(invoice.quantity),
      );
    }

    const lines: DeliveryLineProps[] = [];
    for (const line of this.props.lines) {
      const taken = byLine.get(line.id);
      if (taken === undefined) {
        lines.push(line);
        continue;
      }
      const invoiced = line.invoicedQuantity.sub(taken);
      if (invoiced.isNegative()) {
        return failWith(
          'SALES.INVOICED_BELOW_ZERO',
          'An invoice cannot release more than it invoiced',
          { lineId: line.id, alreadyInvoiced: line.invoicedQuantity.toStorageString() },
        );
      }
      lines.push({ ...line, invoicedQuantity: invoiced });
    }

    return ok(
      new Delivery({
        ...this.props,
        lines,
        updatedAt: input.now,
        updatedBy: input.actorId,
        version: this.props.version + 1,
      }),
    );
  }

  lineById(lineId: string): DeliveryLineProps | null {
    return this.props.lines.find((line) => line.id === lineId) ?? null;
  }

  private moveTo(to: DocumentStatus, input: DeliveryInput): Result<Delivery> {
    const next: Result<TransitionOutcome> = requireTransition(
      this.props,
      to,
      input,
      'delivery',
      'SALES',
    );
    if (!next.ok) {
      return next;
    }
    return ok(
      new Delivery({
        ...this.props,
        status: next.value.status,
        updatedAt: next.value.updatedAt,
        updatedBy: next.value.updatedBy,
        version: next.value.version,
      }),
    );
  }

  get snapshot(): Readonly<DeliveryProps> {
    return this.props;
  }
}

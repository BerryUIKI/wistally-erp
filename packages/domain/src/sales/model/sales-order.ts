import type { Result } from '@wistally/kernel';
import { type Money, Quantity, failWith, isBusinessDate, ok } from '@wistally/kernel';

import { type AmountTotals, lineAmounts, sumLineAmounts } from '../../platform/model/amounts.js';
import {
  type DocumentStatus,
  type TransitionOutcome,
  requireTransition,
} from '../../platform/model/document-status.js';

const MAX_LINES = 200;
const NOTE_MAX_LENGTH = 200;

export interface SalesOrderLineProps {
  readonly id: string;
  readonly salesOrderId: string;
  readonly lineNo: number;
  readonly itemId: string;
  readonly quantity: Quantity;
  readonly unitPrice: Money;
  readonly taxRate: Quantity;
  readonly netAmount: Money;
  readonly taxAmount: Money;
  readonly grossAmount: Money;
  /** How much of this line has already been delivered. Materialized for checks. */
  readonly deliveredQuantity: Quantity;
}

export interface SalesOrderProps {
  readonly id: string;
  readonly companyId: string;
  readonly docNo: string;
  readonly customerPartyId: string;
  readonly warehouseId: string;
  readonly orderDate: string;
  readonly expectedDate: string | null;
  readonly status: DocumentStatus;
  readonly currency: string;
  readonly netAmount: Money;
  readonly taxAmount: Money;
  readonly grossAmount: Money;
  readonly note: string | null;
  readonly lines: readonly SalesOrderLineProps[];
  readonly approvedAt: Date | null;
  readonly approvedBy: string | null;
  readonly createdAt: Date;
  readonly createdBy: string;
  readonly updatedAt: Date;
  readonly updatedBy: string;
  readonly version: number;
}

export interface SalesOrderLineInput {
  readonly id: string;
  readonly itemId: string;
  readonly quantity: Quantity;
  /** Tax exclusive, in the order's currency. */
  readonly unitPrice: Money;
  readonly taxRate: Quantity;
}

export interface SalesOrderHeaderInput {
  readonly customerPartyId: string;
  readonly warehouseId: string;
  readonly orderDate: string;
  readonly expectedDate: string | null;
  readonly note: string | null;
  readonly lines: readonly SalesOrderLineInput[];
}

export interface CreateSalesOrderInput extends SalesOrderHeaderInput {
  readonly id: string;
  readonly companyId: string;
  readonly docNo: string;
  readonly currency: string;
  readonly actorId: string;
  readonly now: Date;
}

export interface UpdateSalesOrderInput extends SalesOrderHeaderInput {
  readonly actorId: string;
  readonly now: Date;
}

export interface DeliveredQuantity {
  readonly lineId: string;
  readonly quantity: Quantity;
}

interface NormalizedOrder {
  readonly expectedDate: string | null;
  readonly note: string | null;
  readonly lines: readonly Omit<SalesOrderLineProps, 'salesOrderId'>[];
  readonly totals: AmountTotals;
}

function normalizeNote(value: string | null): Result<string | null> {
  const note = value?.trim() || null;
  if (note !== null && note.length > NOTE_MAX_LENGTH) {
    return failWith('SALES.INVALID_NOTE', 'A note is at most 200 characters');
  }
  return ok(note);
}

function normalizeHeader(input: SalesOrderHeaderInput): Result<{ expectedDate: string | null }> {
  if (!isBusinessDate(input.orderDate)) {
    return failWith('SALES.INVALID_ORDER_DATE', 'Use a real YYYY-MM-DD order date', {
      orderDate: input.orderDate,
    });
  }
  const expectedDate = input.expectedDate?.trim() || null;
  if (expectedDate !== null) {
    if (!isBusinessDate(expectedDate)) {
      return failWith('SALES.INVALID_EXPECTED_DATE', 'Use a real YYYY-MM-DD expected date', {
        expectedDate,
      });
    }
    if (expectedDate < input.orderDate) {
      return failWith(
        'SALES.INVALID_EXPECTED_DATE',
        'The expected date cannot be before the order date',
        { expectedDate },
      );
    }
  }
  return ok({ expectedDate });
}

function normalizeLines(
  lines: readonly SalesOrderLineInput[],
  currency: string,
): Result<NormalizedOrder['lines']> {
  if (lines.length === 0) {
    return failWith('SALES.ORDER_EMPTY', 'A sales order needs at least one line');
  }
  if (lines.length > MAX_LINES) {
    return failWith('SALES.ORDER_TOO_LARGE', `A sales order holds at most ${MAX_LINES} lines`);
  }

  const seen = new Set<string>();
  const built: Omit<SalesOrderLineProps, 'salesOrderId'>[] = [];
  for (const [index, line] of lines.entries()) {
    if (seen.has(line.itemId)) {
      return failWith('SALES.DUPLICATE_ITEM', 'An item appears twice on the order', {
        itemId: line.itemId,
      });
    }
    seen.add(line.itemId);

    if (line.unitPrice.currency !== currency) {
      return failWith(
        'SALES.CURRENCY_MISMATCH',
        `Every line is priced in the order currency (${currency})`,
        { itemId: line.itemId, currency: line.unitPrice.currency },
      );
    }
    const amounts = lineAmounts(line.quantity, line.unitPrice, line.taxRate);
    if (!amounts.ok) {
      return amounts;
    }
    built.push({
      id: line.id,
      lineNo: index + 1,
      itemId: line.itemId,
      quantity: line.quantity,
      unitPrice: line.unitPrice,
      taxRate: line.taxRate,
      netAmount: amounts.value.net,
      taxAmount: amounts.value.tax,
      grossAmount: amounts.value.gross,
      deliveredQuantity: Quantity.zero(),
    });
  }
  return ok(built);
}

function sumLines(
  lines: readonly { netAmount: Money; taxAmount: Money; grossAmount: Money }[],
  currency: string,
): AmountTotals {
  return sumLineAmounts(
    lines.map((line) => ({ net: line.netAmount, tax: line.taxAmount, gross: line.grossAmount })),
    currency,
  );
}

/**
 * A sales order: what a customer ordered, and how much has gone out.
 *
 * Deliveries never edit the order. They call `recordDelivery`, which enforces
 * the over-delivery invariant inside the aggregate while the order row is
 * locked, so two concurrent deliveries against the same line cannot both pass.
 */
export class SalesOrder {
  private constructor(private readonly props: SalesOrderProps) {}

  static rehydrate(props: SalesOrderProps): SalesOrder {
    return new SalesOrder(props);
  }

  static create(input: CreateSalesOrderInput): Result<SalesOrder> {
    const header = normalizeHeader(input);
    if (!header.ok) {
      return header;
    }
    const note = normalizeNote(input.note);
    if (!note.ok) {
      return note;
    }
    const lines = normalizeLines(input.lines, input.currency);
    if (!lines.ok) {
      return lines;
    }
    const totals = sumLines(lines.value, input.currency);

    return ok(
      new SalesOrder({
        id: input.id,
        companyId: input.companyId,
        docNo: input.docNo,
        customerPartyId: input.customerPartyId,
        warehouseId: input.warehouseId,
        orderDate: input.orderDate,
        expectedDate: header.value.expectedDate,
        status: 'draft',
        currency: input.currency,
        netAmount: totals.net,
        taxAmount: totals.tax,
        grossAmount: totals.gross,
        note: note.value,
        lines: lines.value.map((line) => ({ ...line, salesOrderId: input.id })),
        approvedAt: null,
        approvedBy: null,
        createdAt: input.now,
        createdBy: input.actorId,
        updatedAt: input.now,
        updatedBy: input.actorId,
        version: 1,
      }),
    );
  }

  /** Replaces the header and every line. Only a draft may be edited. */
  updateDraft(input: UpdateSalesOrderInput): Result<SalesOrder> {
    if (this.props.status !== 'draft') {
      return failWith('SALES.ORDER_NOT_DRAFT', 'Only a draft order can be edited', {
        status: this.props.status,
      });
    }
    const header = normalizeHeader(input);
    if (!header.ok) {
      return header;
    }
    const note = normalizeNote(input.note);
    if (!note.ok) {
      return note;
    }
    const lines = normalizeLines(input.lines, this.props.currency);
    if (!lines.ok) {
      return lines;
    }
    const totals = sumLines(lines.value, this.props.currency);

    return ok(
      new SalesOrder({
        ...this.props,
        customerPartyId: input.customerPartyId,
        warehouseId: input.warehouseId,
        orderDate: input.orderDate,
        expectedDate: header.value.expectedDate,
        netAmount: totals.net,
        taxAmount: totals.tax,
        grossAmount: totals.gross,
        note: note.value,
        lines: lines.value.map((line) => ({ ...line, salesOrderId: this.props.id })),
        updatedAt: input.now,
        updatedBy: input.actorId,
        version: this.props.version + 1,
      }),
    );
  }

  submit(input: { actorId: string; now: Date }): Result<SalesOrder> {
    return this.moveTo('submitted', input, 'sales order');
  }

  approve(input: { actorId: string; now: Date }): Result<SalesOrder> {
    const moved = this.moveTo('approved', input, 'sales order');
    if (!moved.ok) {
      return moved;
    }
    return ok(
      new SalesOrder({
        ...moved.value.snapshot,
        approvedAt: input.now,
        approvedBy: input.actorId,
      }),
    );
  }

  cancel(input: { actorId: string; now: Date }): Result<SalesOrder> {
    return this.moveTo('cancelled', input, 'sales order');
  }

  /**
   * Adds delivered quantities to the lines, refusing anything beyond what was
   * ordered. The caller holds the order row lock for the whole posting.
   */
  recordDelivery(
    deliveries: readonly DeliveredQuantity[],
    input: { readonly actorId: string; readonly now: Date },
  ): Result<SalesOrder> {
    if (this.props.status !== 'approved') {
      return failWith('SALES.ORDER_NOT_APPROVED', 'Only an approved order can be delivered', {
        status: this.props.status,
      });
    }

    const byLine = new Map<string, Quantity>();
    for (const delivery of deliveries) {
      if (delivery.quantity.isZero() || delivery.quantity.isNegative()) {
        return failWith('SALES.INVALID_QUANTITY', 'A delivered quantity must be positive');
      }
      byLine.set(
        delivery.lineId,
        (byLine.get(delivery.lineId) ?? Quantity.zero()).add(delivery.quantity),
      );
    }

    const lines: SalesOrderLineProps[] = [];
    for (const line of this.props.lines) {
      const extra = byLine.get(line.id);
      if (extra === undefined) {
        lines.push(line);
        continue;
      }
      const delivered = line.deliveredQuantity.add(extra);
      if (delivered.compare(line.quantity) > 0) {
        return failWith(
          'SALES.OVER_DELIVERY',
          'Delivered quantity cannot exceed the ordered quantity',
          {
            lineId: line.id,
            itemId: line.itemId,
            ordered: line.quantity.toStorageString(),
            alreadyDelivered: line.deliveredQuantity.toStorageString(),
            requested: extra.toStorageString(),
          },
        );
      }
      lines.push({ ...line, deliveredQuantity: delivered });
    }

    const unknown = [...byLine.keys()].filter(
      (id) => !this.props.lines.some((line) => line.id === id),
    );
    if (unknown.length > 0) {
      return failWith('SALES.ORDER_LINE_NOT_FOUND', 'That line is not on this order', {
        lineIds: unknown,
      });
    }

    return ok(
      new SalesOrder({
        ...this.props,
        lines,
        updatedAt: input.now,
        updatedBy: input.actorId,
        version: this.props.version + 1,
      }),
    );
  }

  /**
   * Takes delivered quantities back off the lines when a delivery is reversed.
   *
   * No status gate: a delivery can be reversed whatever the order is doing,
   * and the only rule is that the delivered quantity never goes negative.
   */
  releaseDelivery(
    deliveries: readonly DeliveredQuantity[],
    input: { readonly actorId: string; readonly now: Date },
  ): Result<SalesOrder> {
    const byLine = new Map<string, Quantity>();
    for (const delivery of deliveries) {
      byLine.set(
        delivery.lineId,
        (byLine.get(delivery.lineId) ?? Quantity.zero()).add(delivery.quantity),
      );
    }

    const lines: SalesOrderLineProps[] = [];
    for (const line of this.props.lines) {
      const released = byLine.get(line.id);
      if (released === undefined) {
        lines.push(line);
        continue;
      }
      const delivered = line.deliveredQuantity.sub(released);
      if (delivered.isNegative()) {
        return failWith(
          'SALES.DELIVERED_BELOW_ZERO',
          'A reversal cannot release more than was delivered',
          { lineId: line.id, alreadyDelivered: line.deliveredQuantity.toStorageString() },
        );
      }
      lines.push({ ...line, deliveredQuantity: delivered });
    }

    return ok(
      new SalesOrder({
        ...this.props,
        lines,
        updatedAt: input.now,
        updatedBy: input.actorId,
        version: this.props.version + 1,
      }),
    );
  }

  lineById(lineId: string): SalesOrderLineProps | null {
    return this.props.lines.find((line) => line.id === lineId) ?? null;
  }

  /** Ordered minus already delivered. Never negative. */
  remainingQuantity(line: SalesOrderLineProps): Quantity {
    const remaining = line.quantity.sub(line.deliveredQuantity);
    return remaining.isNegative() ? Quantity.zero() : remaining;
  }

  private moveTo(
    to: DocumentStatus,
    input: { actorId: string; now: Date },
    entity: string,
  ): Result<SalesOrder> {
    const next: Result<TransitionOutcome> = requireTransition(
      this.props,
      to,
      input,
      entity,
      'SALES',
    );
    if (!next.ok) {
      return next;
    }
    return ok(
      new SalesOrder({
        ...this.props,
        status: next.value.status,
        updatedAt: next.value.updatedAt,
        updatedBy: next.value.updatedBy,
        version: next.value.version,
      }),
    );
  }

  get snapshot(): Readonly<SalesOrderProps> {
    return this.props;
  }
}

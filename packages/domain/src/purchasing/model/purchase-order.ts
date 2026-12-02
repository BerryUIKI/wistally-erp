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

export interface PurchaseOrderLineProps {
  readonly id: string;
  readonly purchaseOrderId: string;
  readonly lineNo: number;
  readonly itemId: string;
  readonly quantity: Quantity;
  readonly unitPrice: Money;
  readonly taxRate: Quantity;
  readonly netAmount: Money;
  readonly taxAmount: Money;
  readonly grossAmount: Money;
  /** How much of this line has already been received. Materialized for checks. */
  readonly receivedQuantity: Quantity;
}

export interface PurchaseOrderProps {
  readonly id: string;
  readonly companyId: string;
  readonly docNo: string;
  readonly supplierPartyId: string;
  readonly warehouseId: string;
  readonly orderDate: string;
  readonly expectedDate: string | null;
  readonly status: DocumentStatus;
  readonly currency: string;
  readonly netAmount: Money;
  readonly taxAmount: Money;
  readonly grossAmount: Money;
  readonly note: string | null;
  readonly lines: readonly PurchaseOrderLineProps[];
  readonly approvedAt: Date | null;
  readonly approvedBy: string | null;
  readonly createdAt: Date;
  readonly createdBy: string;
  readonly updatedAt: Date;
  readonly updatedBy: string;
  readonly version: number;
}

export interface PurchaseOrderLineInput {
  readonly id: string;
  readonly itemId: string;
  readonly quantity: Quantity;
  /** Tax exclusive, in the order's currency. */
  readonly unitPrice: Money;
  readonly taxRate: Quantity;
}

export interface OrderHeaderInput {
  readonly supplierPartyId: string;
  readonly warehouseId: string;
  readonly orderDate: string;
  readonly expectedDate: string | null;
  readonly note: string | null;
  readonly lines: readonly PurchaseOrderLineInput[];
}

export interface CreatePurchaseOrderInput extends OrderHeaderInput {
  readonly id: string;
  readonly companyId: string;
  readonly docNo: string;
  readonly currency: string;
  readonly actorId: string;
  readonly now: Date;
}

export interface UpdatePurchaseOrderInput extends OrderHeaderInput {
  readonly actorId: string;
  readonly now: Date;
}

export interface ReceivedQuantity {
  readonly lineId: string;
  readonly quantity: Quantity;
}

interface NormalizedOrder {
  readonly expectedDate: string | null;
  readonly note: string | null;
  readonly lines: readonly Omit<PurchaseOrderLineProps, 'purchaseOrderId'>[];
  readonly totals: AmountTotals;
}

function normalizeNote(value: string | null): Result<string | null> {
  const note = value?.trim() || null;
  if (note !== null && note.length > NOTE_MAX_LENGTH) {
    return failWith('PURCHASING.INVALID_NOTE', 'A note is at most 200 characters');
  }
  return ok(note);
}

function normalizeHeader(input: OrderHeaderInput): Result<{ expectedDate: string | null }> {
  if (!isBusinessDate(input.orderDate)) {
    return failWith('PURCHASING.INVALID_ORDER_DATE', 'Use a real YYYY-MM-DD order date', {
      orderDate: input.orderDate,
    });
  }
  const expectedDate = input.expectedDate?.trim() || null;
  if (expectedDate !== null) {
    if (!isBusinessDate(expectedDate)) {
      return failWith('PURCHASING.INVALID_EXPECTED_DATE', 'Use a real YYYY-MM-DD expected date', {
        expectedDate,
      });
    }
    if (expectedDate < input.orderDate) {
      return failWith(
        'PURCHASING.INVALID_EXPECTED_DATE',
        'The expected date cannot be before the order date',
        { expectedDate },
      );
    }
  }
  return ok({ expectedDate });
}

function normalizeLines(
  lines: readonly PurchaseOrderLineInput[],
  currency: string,
): Result<NormalizedOrder['lines']> {
  if (lines.length === 0) {
    return failWith('PURCHASING.ORDER_EMPTY', 'A purchase order needs at least one line');
  }
  if (lines.length > MAX_LINES) {
    return failWith(
      'PURCHASING.ORDER_TOO_LARGE',
      `A purchase order holds at most ${MAX_LINES} lines`,
    );
  }

  const seen = new Set<string>();
  const built: Omit<PurchaseOrderLineProps, 'purchaseOrderId'>[] = [];
  for (const [index, line] of lines.entries()) {
    if (seen.has(line.itemId)) {
      return failWith('PURCHASING.DUPLICATE_ITEM', 'An item appears twice on the order', {
        itemId: line.itemId,
      });
    }
    seen.add(line.itemId);

    if (line.unitPrice.currency !== currency) {
      return failWith(
        'PURCHASING.CURRENCY_MISMATCH',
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
      receivedQuantity: Quantity.zero(),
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
 * A purchase order: what was ordered, from whom, and how much has arrived.
 *
 * Receipts never edit the order. They call `recordReceipt`, which enforces the
 * over-receipt invariant inside the aggregate while the order row is locked,
 * so two concurrent receipts against the same line cannot both pass.
 */
export class PurchaseOrder {
  private constructor(private readonly props: PurchaseOrderProps) {}

  static rehydrate(props: PurchaseOrderProps): PurchaseOrder {
    return new PurchaseOrder(props);
  }

  static create(input: CreatePurchaseOrderInput): Result<PurchaseOrder> {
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
      new PurchaseOrder({
        id: input.id,
        companyId: input.companyId,
        docNo: input.docNo,
        supplierPartyId: input.supplierPartyId,
        warehouseId: input.warehouseId,
        orderDate: input.orderDate,
        expectedDate: header.value.expectedDate,
        status: 'draft',
        currency: input.currency,
        netAmount: totals.net,
        taxAmount: totals.tax,
        grossAmount: totals.gross,
        note: note.value,
        lines: lines.value.map((line) => ({ ...line, purchaseOrderId: input.id })),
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
  updateDraft(input: UpdatePurchaseOrderInput): Result<PurchaseOrder> {
    if (this.props.status !== 'draft') {
      return failWith('PURCHASING.ORDER_NOT_DRAFT', 'Only a draft order can be edited', {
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
      new PurchaseOrder({
        ...this.props,
        supplierPartyId: input.supplierPartyId,
        warehouseId: input.warehouseId,
        orderDate: input.orderDate,
        expectedDate: header.value.expectedDate,
        netAmount: totals.net,
        taxAmount: totals.tax,
        grossAmount: totals.gross,
        note: note.value,
        lines: lines.value.map((line) => ({ ...line, purchaseOrderId: this.props.id })),
        updatedAt: input.now,
        updatedBy: input.actorId,
        version: this.props.version + 1,
      }),
    );
  }

  submit(input: { actorId: string; now: Date }): Result<PurchaseOrder> {
    return this.moveTo('submitted', input, 'purchase order');
  }

  approve(input: { actorId: string; now: Date }): Result<PurchaseOrder> {
    const moved = this.moveTo('approved', input, 'purchase order');
    if (!moved.ok) {
      return moved;
    }
    return ok(
      new PurchaseOrder({
        ...moved.value.snapshot,
        approvedAt: input.now,
        approvedBy: input.actorId,
      }),
    );
  }

  cancel(input: { actorId: string; now: Date }): Result<PurchaseOrder> {
    return this.moveTo('cancelled', input, 'purchase order');
  }

  /**
   * Adds received quantities to the lines, refusing anything beyond what was
   * ordered. The caller holds the order row lock for the whole posting.
   */
  recordReceipt(
    receipts: readonly ReceivedQuantity[],
    input: { actorId: string; now: Date },
  ): Result<PurchaseOrder> {
    if (this.props.status !== 'approved') {
      return failWith('PURCHASING.ORDER_NOT_APPROVED', 'Only an approved order can be received', {
        status: this.props.status,
      });
    }

    const byLine = new Map<string, Quantity>();
    for (const receipt of receipts) {
      if (receipt.quantity.isZero() || receipt.quantity.isNegative()) {
        return failWith('PURCHASING.INVALID_QUANTITY', 'A received quantity must be positive');
      }
      byLine.set(
        receipt.lineId,
        (byLine.get(receipt.lineId) ?? Quantity.zero()).add(receipt.quantity),
      );
    }

    const lines: PurchaseOrderLineProps[] = [];
    for (const line of this.props.lines) {
      const extra = byLine.get(line.id);
      if (extra === undefined) {
        lines.push(line);
        continue;
      }
      const received = line.receivedQuantity.add(extra);
      if (received.compare(line.quantity) > 0) {
        return failWith(
          'PURCHASING.OVER_RECEIPT',
          'Received quantity cannot exceed the ordered quantity',
          {
            lineId: line.id,
            itemId: line.itemId,
            ordered: line.quantity.toStorageString(),
            alreadyReceived: line.receivedQuantity.toStorageString(),
            requested: extra.toStorageString(),
          },
        );
      }
      lines.push({ ...line, receivedQuantity: received });
    }

    const unknown = [...byLine.keys()].filter(
      (id) => !this.props.lines.some((line) => line.id === id),
    );
    if (unknown.length > 0) {
      return failWith('PURCHASING.ORDER_LINE_NOT_FOUND', 'That line is not on this order', {
        lineIds: unknown,
      });
    }

    return ok(
      new PurchaseOrder({
        ...this.props,
        lines,
        updatedAt: input.now,
        updatedBy: input.actorId,
        version: this.props.version + 1,
      }),
    );
  }

  /**
   * Takes received quantities back off the lines when a receipt is reversed.
   *
   * No status gate: a receipt can be reversed whatever the order is doing, and
   * the only rule is that the received quantity never goes negative.
   */
  releaseReceipt(
    receipts: readonly ReceivedQuantity[],
    input: { readonly actorId: string; readonly now: Date },
  ): Result<PurchaseOrder> {
    const byLine = new Map<string, Quantity>();
    for (const receipt of receipts) {
      byLine.set(
        receipt.lineId,
        (byLine.get(receipt.lineId) ?? Quantity.zero()).add(receipt.quantity),
      );
    }

    const lines: PurchaseOrderLineProps[] = [];
    for (const line of this.props.lines) {
      const released = byLine.get(line.id);
      if (released === undefined) {
        lines.push(line);
        continue;
      }
      const received = line.receivedQuantity.sub(released);
      if (received.isNegative()) {
        return failWith(
          'PURCHASING.RECEIVED_BELOW_ZERO',
          'A reversal cannot release more than was received',
          { lineId: line.id, alreadyReceived: line.receivedQuantity.toStorageString() },
        );
      }
      lines.push({ ...line, receivedQuantity: received });
    }

    return ok(
      new PurchaseOrder({
        ...this.props,
        lines,
        updatedAt: input.now,
        updatedBy: input.actorId,
        version: this.props.version + 1,
      }),
    );
  }

  lineById(lineId: string): PurchaseOrderLineProps | null {
    return this.props.lines.find((line) => line.id === lineId) ?? null;
  }

  /** Ordered minus already received. Never negative. */
  remainingQuantity(line: PurchaseOrderLineProps): Quantity {
    const remaining = line.quantity.sub(line.receivedQuantity);
    return remaining.isNegative() ? Quantity.zero() : remaining;
  }

  private moveTo(
    to: DocumentStatus,
    input: { actorId: string; now: Date },
    entity: string,
  ): Result<PurchaseOrder> {
    const next: Result<TransitionOutcome> = requireTransition(this.props, to, input, entity);
    if (!next.ok) {
      return next;
    }
    return ok(
      new PurchaseOrder({
        ...this.props,
        status: next.value.status,
        updatedAt: next.value.updatedAt,
        updatedBy: next.value.updatedBy,
        version: next.value.version,
      }),
    );
  }

  get snapshot(): Readonly<PurchaseOrderProps> {
    return this.props;
  }
}

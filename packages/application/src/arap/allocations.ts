import type { AllocationRequest, SuggestedAllocationView } from '@wistally/contracts';
import type {
  AllocationOwnerType,
  AllocationRepository,
  AuditLogRepository,
  DocumentStatus,
  OpenItem,
  OpenItemRepository,
  OpenItemType,
  PaymentRepository,
  ReceiptRepository,
} from '@wistally/domain';
import { Allocation as AllocationModel } from '@wistally/domain';
import type { Clock, IdGenerator, Money, Result, Tx, UnitOfWork } from '@wistally/kernel';
import { Money as MoneyValue, fail, failWith, ok } from '@wistally/kernel';

export interface AllocateInput {
  readonly companyId: string;
  readonly kind: AllocationOwnerType;
  readonly id: string;
  readonly actorId: string;
  readonly ip: string | null;
  readonly allocations: readonly AllocationRequest[];
}

export interface UnallocateInput {
  readonly companyId: string;
  readonly kind: AllocationOwnerType;
  readonly id: string;
  readonly allocationId: string;
  readonly actorId: string;
  readonly ip: string | null;
}

export interface SuggestAllocationsInput {
  readonly companyId: string;
  readonly kind: AllocationOwnerType;
  readonly id: string;
}

interface OwnerSnapshot {
  readonly kind: AllocationOwnerType;
  readonly id: string;
  readonly docNo: string;
  readonly partyId: string;
  readonly currency: string;
  readonly amount: Money;
  readonly status: DocumentStatus;
}

interface OwnerDeps {
  readonly receipts: ReceiptRepository;
  readonly payments: PaymentRepository;
}

async function lockOwner(
  tx: Tx,
  deps: OwnerDeps,
  kind: AllocationOwnerType,
  companyId: string,
  id: string,
): Promise<Result<OwnerSnapshot>> {
  if (kind === 'receipt') {
    const receipt = await deps.receipts.lockById(tx, companyId, id);
    if (!receipt) {
      return failWith('ARAP.RECEIPT_NOT_FOUND', 'Receipt not found', { id });
    }
    const props = receipt.snapshot;
    return ok({
      kind,
      id: props.id,
      docNo: props.docNo,
      partyId: props.customerPartyId,
      currency: props.currency,
      amount: props.amount,
      status: props.status,
    });
  }
  const payment = await deps.payments.lockById(tx, companyId, id);
  if (!payment) {
    return failWith('ARAP.PAYMENT_NOT_FOUND', 'Payment not found', { id });
  }
  const props = payment.snapshot;
  return ok({
    kind,
    id: props.id,
    docNo: props.docNo,
    partyId: props.supplierPartyId,
    currency: props.currency,
    amount: props.amount,
    status: props.status,
  });
}

async function allocatedOut(
  tx: Tx,
  allocations: AllocationRepository,
  kind: AllocationOwnerType,
  companyId: string,
  id: string,
  currency: string,
): Promise<Money> {
  return kind === 'receipt'
    ? allocations.sumByReceipt(tx, companyId, id, currency)
    : allocations.sumByPayment(tx, companyId, id, currency);
}

function itemTypeOf(kind: AllocationOwnerType): OpenItemType {
  return kind === 'receipt' ? 'receivable' : 'payable';
}

function notPosted(kind: AllocationOwnerType, status: DocumentStatus): Result<never> {
  return kind === 'receipt'
    ? failWith('ARAP.RECEIPT_NOT_POSTED', 'Only a posted receipt can be allocated', { status })
    : failWith('ARAP.PAYMENT_NOT_POSTED', 'Only a posted payment can be allocated', { status });
}

/**
 * Applies part of a posted receipt or payment to open items.
 *
 * The document row is locked first, then the open items in id order, so two
 * allocations can never overdraw the same invoice and never deadlock on each
 * other. Nothing here touches the ledger: the cash document already booked the
 * whole amount.
 */
export class AllocateUseCase {
  constructor(
    private readonly uow: UnitOfWork,
    private readonly receipts: ReceiptRepository,
    private readonly payments: PaymentRepository,
    private readonly openItems: OpenItemRepository,
    private readonly allocations: AllocationRepository,
    private readonly audit: AuditLogRepository,
    private readonly clock: Clock,
    private readonly ids: IdGenerator,
  ) {}

  async execute(input: AllocateInput): Promise<Result<void>> {
    const now = this.clock.now();
    return this.uow.transaction(async (tx) => {
      const owner = await lockOwner(
        tx,
        { receipts: this.receipts, payments: this.payments },
        input.kind,
        input.companyId,
        input.id,
      );
      if (!owner.ok) {
        return owner;
      }
      if (owner.value.status !== 'posted') {
        return notPosted(input.kind, owner.value.status);
      }

      const already = await allocatedOut(
        tx,
        this.allocations,
        input.kind,
        input.companyId,
        owner.value.id,
        owner.value.currency,
      );

      const seen = new Set<string>();
      const requested: { openItemId: string; amount: Money }[] = [];
      let total = MoneyValue.zero(owner.value.currency);
      for (const entry of input.allocations) {
        if (seen.has(entry.openItemId)) {
          return failWith(
            'ARAP.DUPLICATE_ALLOCATION',
            'An open item appears twice in one allocation request',
            { openItemId: entry.openItemId },
          );
        }
        seen.add(entry.openItemId);

        let amount: Money;
        try {
          amount = MoneyValue.fromString(entry.amount, owner.value.currency);
        } catch {
          return failWith('ARAP.INVALID_AMOUNT', 'Use a decimal allocation amount', {
            openItemId: entry.openItemId,
          });
        }
        if (amount.isZero() || amount.isNegative()) {
          return failWith('ARAP.INVALID_AMOUNT', 'An allocation must be positive', {
            openItemId: entry.openItemId,
          });
        }
        total = total.add(amount);
        requested.push({ openItemId: entry.openItemId, amount });
      }

      if (already.add(total).compare(owner.value.amount) > 0) {
        return failWith(
          'ARAP.DOCUMENT_OVER_ALLOCATED',
          'Allocations cannot exceed the amount of the document',
          {
            docNo: owner.value.docNo,
            amount: owner.value.amount.toStorageString(),
            alreadyAllocated: already.toStorageString(),
            requested: total.toStorageString(),
          },
        );
      }

      requested.sort((left, right) => left.openItemId.localeCompare(right.openItemId));
      for (const entry of requested) {
        const item = await this.openItems.lockById(tx, input.companyId, entry.openItemId);
        if (!item) {
          return failWith('ARAP.OPEN_ITEM_NOT_FOUND', 'Open item not found', {
            openItemId: entry.openItemId,
          });
        }
        const itemProps = item.snapshot;
        if (itemProps.partyId !== owner.value.partyId) {
          return failWith(
            'ARAP.ALLOCATION_PARTY_MISMATCH',
            'An allocation can only settle the same party it came from',
            { openItemId: entry.openItemId },
          );
        }
        if (itemProps.type !== itemTypeOf(input.kind)) {
          return failWith(
            'ARAP.ALLOCATION_TYPE_MISMATCH',
            input.kind === 'receipt'
              ? 'A receipt settles receivables, not payables'
              : 'A payment settles payables, not receivables',
            { openItemId: entry.openItemId, type: itemProps.type },
          );
        }
        if (itemProps.currency !== owner.value.currency) {
          return failWith('ARAP.CURRENCY_MISMATCH', 'Allocations are same-currency only', {
            openItemId: entry.openItemId,
          });
        }

        const existing = await this.allocations.findByOwnerAndItem(
          tx,
          input.companyId,
          input.kind,
          owner.value.id,
          entry.openItemId,
          owner.value.currency,
        );
        if (existing) {
          return failWith(
            'ARAP.DUPLICATE_ALLOCATION',
            'This document is already allocated to that open item',
            { openItemId: entry.openItemId, allocationId: existing.snapshot.id },
          );
        }

        const allocated = item.allocate(entry.amount, { actorId: input.actorId, now });
        if (!allocated.ok) {
          return fail(allocated.error);
        }
        const saved = await this.openItems.update(tx, allocated.value);
        if (!saved) {
          return failWith(
            'ARAP.VERSION_CONFLICT',
            'This open item was changed by somebody else; reload and try again',
          );
        }

        const allocation = AllocationModel.create({
          id: this.ids.next(),
          companyId: input.companyId,
          ownerType: input.kind,
          ownerId: owner.value.id,
          openItemId: entry.openItemId,
          amount: entry.amount,
          actorId: input.actorId,
          now,
        });
        if (!allocation.ok) {
          return fail(allocation.error);
        }
        await this.allocations.insert(tx, allocation.value);

        await this.audit.append(tx, {
          id: this.ids.next(),
          companyId: input.companyId,
          actorId: input.actorId,
          action: input.kind === 'receipt' ? 'arap.receipt.allocated' : 'arap.payment.allocated',
          entityType: input.kind,
          entityId: owner.value.id,
          before: {
            openItemId: entry.openItemId,
            status: itemProps.status,
            remaining: itemProps.remainingAmount.toStorageString(),
          },
          after: {
            openItemId: entry.openItemId,
            allocationId: allocation.value.snapshot.id,
            amount: entry.amount.toStorageString(),
            status: allocated.value.snapshot.status,
            remaining: allocated.value.snapshot.remainingAmount.toStorageString(),
          },
          ip: input.ip,
          createdAt: now,
        });
      }

      return ok(undefined);
    });
  }
}

/** Undoes one allocation and puts the amount back into the open item. */
export class UnallocateUseCase {
  constructor(
    private readonly uow: UnitOfWork,
    private readonly receipts: ReceiptRepository,
    private readonly payments: PaymentRepository,
    private readonly openItems: OpenItemRepository,
    private readonly allocations: AllocationRepository,
    private readonly audit: AuditLogRepository,
    private readonly clock: Clock,
    private readonly ids: IdGenerator,
  ) {}

  async execute(input: UnallocateInput): Promise<Result<void>> {
    const now = this.clock.now();
    return this.uow.transaction(async (tx) => {
      const owner = await lockOwner(
        tx,
        { receipts: this.receipts, payments: this.payments },
        input.kind,
        input.companyId,
        input.id,
      );
      if (!owner.ok) {
        return owner;
      }
      if (owner.value.status !== 'posted') {
        return notPosted(input.kind, owner.value.status);
      }

      const allocation = await this.allocations.findById(
        tx,
        input.companyId,
        input.allocationId,
        owner.value.currency,
      );
      if (
        !allocation ||
        allocation.snapshot.ownerType !== input.kind ||
        allocation.snapshot.ownerId !== owner.value.id
      ) {
        return failWith('ARAP.ALLOCATION_NOT_FOUND', 'Allocation not found', {
          allocationId: input.allocationId,
        });
      }

      const item = await this.openItems.lockById(
        tx,
        input.companyId,
        allocation.snapshot.openItemId,
      );
      if (!item) {
        return failWith('ARAP.OPEN_ITEM_NOT_FOUND', 'Open item not found', {
          openItemId: allocation.snapshot.openItemId,
        });
      }

      const released = item.release(allocation.snapshot.amount, {
        actorId: input.actorId,
        now,
      });
      if (!released.ok) {
        return fail(released.error);
      }
      const saved = await this.openItems.update(tx, released.value);
      if (!saved) {
        return failWith(
          'ARAP.VERSION_CONFLICT',
          'This open item was changed by somebody else; reload and try again',
        );
      }
      await this.allocations.delete(tx, input.companyId, allocation.snapshot.id);

      await this.audit.append(tx, {
        id: this.ids.next(),
        companyId: input.companyId,
        actorId: input.actorId,
        action: input.kind === 'receipt' ? 'arap.receipt.unallocated' : 'arap.payment.unallocated',
        entityType: input.kind,
        entityId: owner.value.id,
        before: {
          openItemId: allocation.snapshot.openItemId,
          amount: allocation.snapshot.amount.toStorageString(),
          remaining: item.snapshot.remainingAmount.toStorageString(),
        },
        after: {
          openItemId: allocation.snapshot.openItemId,
          allocationId: allocation.snapshot.id,
          status: released.value.snapshot.status,
          remaining: released.value.snapshot.remainingAmount.toStorageString(),
        },
        ip: input.ip,
        createdAt: now,
      });

      return ok(undefined);
    });
  }
}

/**
 * Proposes how to apply the unallocated remainder of a document.
 *
 * Oldest due date first, and an exact match wins: when the remainder equals one
 * open item exactly, the proposal settles that one and nothing else. The caller
 * shows the proposal and writes it only after the user confirms.
 */
export class SuggestAllocationsUseCase {
  constructor(
    private readonly uow: UnitOfWork,
    private readonly receipts: ReceiptRepository,
    private readonly payments: PaymentRepository,
    private readonly openItems: OpenItemRepository,
  ) {}

  async execute(input: SuggestAllocationsInput): Promise<Result<SuggestedAllocationView[]>> {
    return this.uow.transaction(async (tx) => {
      let amount: Money;
      let allocated: Money;
      let partyId: string;
      let currency: string;
      if (input.kind === 'receipt') {
        const row = await this.receipts.findById(tx, input.companyId, input.id);
        if (!row) {
          return failWith('ARAP.RECEIPT_NOT_FOUND', 'Receipt not found', { id: input.id });
        }
        amount = row.receipt.snapshot.amount;
        allocated = row.allocatedAmount;
        partyId = row.receipt.snapshot.customerPartyId;
        currency = row.receipt.snapshot.currency;
      } else {
        const row = await this.payments.findById(tx, input.companyId, input.id);
        if (!row) {
          return failWith('ARAP.PAYMENT_NOT_FOUND', 'Payment not found', { id: input.id });
        }
        amount = row.payment.snapshot.amount;
        allocated = row.allocatedAmount;
        partyId = row.payment.snapshot.supplierPartyId;
        currency = row.payment.snapshot.currency;
      }

      const remaining = amount.sub(allocated);
      if (remaining.isZero() || remaining.isNegative()) {
        return ok([]);
      }

      const rows = await this.openItems.list(tx, input.companyId, {
        type: itemTypeOf(input.kind),
        partyId,
        unsettledOnly: true,
        limit: 500,
      });
      const candidates: OpenItem[] = rows
        .map((row) => row.item)
        .filter(
          (item) => item.snapshot.currency === currency && !item.snapshot.remainingAmount.isZero(),
        )
        .sort(
          (left, right) =>
            left.snapshot.dueDate.localeCompare(right.snapshot.dueDate) ||
            left.snapshot.docDate.localeCompare(right.snapshot.docDate) ||
            left.snapshot.id.localeCompare(right.snapshot.id),
        );

      const exact = candidates.find((item) => item.snapshot.remainingAmount.equals(remaining));
      if (exact) {
        return ok([suggestionOf(exact, remaining)]);
      }

      const suggestions: SuggestedAllocationView[] = [];
      let left = remaining;
      for (const item of candidates) {
        if (left.isZero()) {
          break;
        }
        const itemRemaining = item.snapshot.remainingAmount;
        const take = itemRemaining.compare(left) <= 0 ? itemRemaining : left;
        suggestions.push(suggestionOf(item, take));
        left = left.sub(take);
      }
      return ok(suggestions);
    });
  }
}

function suggestionOf(item: OpenItem, amount: Money): SuggestedAllocationView {
  const props = item.snapshot;
  return {
    openItemId: props.id,
    sourceNo: props.sourceNo,
    docDate: props.docDate,
    dueDate: props.dueDate,
    remainingAmount: props.remainingAmount.toStorageString(),
    suggestedAmount: amount.toStorageString(),
  };
}

import type { CreateReceiptRequest, ListReceiptsQuery, ReceiptView } from '@wistally/contracts';
import type {
  AllocationRepository,
  AuditLogRepository,
  CompanyRepository,
  DocumentSequenceRepository,
  PartyRepository,
  Receipt,
  ReceiptAllocationRow,
  ReceiptListRow,
  ReceiptRepository,
} from '@wistally/domain';
import { Receipt as ReceiptModel, bankKeyOf } from '@wistally/domain';
import type { Clock, IdGenerator, Result, Tx, UnitOfWork } from '@wistally/kernel';
import { Money, businessDate, fail, failWith, ok } from '@wistally/kernel';

import { periodKeyOf } from '../accounting/journals.js';
import type { PostingService } from '../accounting/posting.js';
import type { JournalReverser } from '../accounting/reversal-service.js';

export interface CreateReceiptInput extends CreateReceiptRequest {
  readonly companyId: string;
  readonly actorId: string;
  readonly ip: string | null;
}

export function toReceiptView(
  row: ReceiptListRow,
  allocations: readonly ReceiptAllocationRow[] = [],
): ReceiptView {
  const props = row.receipt.snapshot;
  return {
    id: props.id,
    docNo: props.docNo,
    customerPartyId: props.customerPartyId,
    customerCode: row.customerCode,
    customerName: row.customerName,
    receiptDate: props.receiptDate,
    method: props.method,
    status: props.status,
    currency: props.currency,
    amount: props.amount.toStorageString(),
    allocatedAmount: row.allocatedAmount.toStorageString(),
    unallocatedAmount: props.amount.sub(row.allocatedAmount).toStorageString(),
    reference: props.reference,
    note: props.note,
    allocations: allocations.map(
      ({ allocation, openItemSourceNo, openItemDocDate, openItemDueDate }) => ({
        id: allocation.snapshot.id,
        openItemId: allocation.snapshot.openItemId,
        sourceNo: openItemSourceNo,
        docDate: openItemDocDate,
        dueDate: openItemDueDate,
        amount: allocation.snapshot.amount.toStorageString(),
        createdAt: allocation.snapshot.createdAt.toISOString(),
      }),
    ),
    reversalOfId: props.reversalOfId,
    reversalOfDocNo: row.reversalOfDocNo,
    postedAt: props.postedAt?.toISOString() ?? null,
    postedBy: props.postedBy,
    createdAt: props.createdAt.toISOString(),
    createdBy: props.createdBy,
    updatedAt: props.updatedAt.toISOString(),
    version: props.version,
  };
}

export class CreateReceiptUseCase {
  constructor(
    private readonly uow: UnitOfWork,
    private readonly receipts: ReceiptRepository,
    private readonly parties: PartyRepository,
    private readonly companies: CompanyRepository,
    private readonly sequences: DocumentSequenceRepository,
    private readonly audit: AuditLogRepository,
    private readonly clock: Clock,
    private readonly ids: IdGenerator,
  ) {}

  async execute(input: CreateReceiptInput): Promise<Result<ReceiptView>> {
    const now = this.clock.now();
    return this.uow.transaction(async (tx) => {
      const company = await this.companies.findById(tx, input.companyId);
      if (!company) {
        return failWith<ReceiptView>('ORG.COMPANY_NOT_FOUND', 'Company not found');
      }
      const customer = await this.parties.findById(tx, input.companyId, input.customerPartyId);
      if (!customer) {
        return failWith<ReceiptView>('PARTY.PARTY_NOT_FOUND', 'Customer not found');
      }
      if (!customer.hasRole('customer')) {
        return failWith<ReceiptView>(
          'ARAP.PARTY_NOT_CUSTOMER',
          'That partner does not hold the customer role',
          { partyId: input.customerPartyId },
        );
      }

      let amount: Money;
      try {
        amount = Money.fromString(input.amount, company.baseCurrency);
      } catch {
        return failWith<ReceiptView>('ARAP.INVALID_AMOUNT', 'Use a decimal receipt amount');
      }

      const docNo = await this.sequences.allocate(tx, {
        companyId: input.companyId,
        docType: 'receipt',
        periodKey: periodKeyOf(input.receiptDate),
        prefix: 'RC',
        padding: 4,
      });

      const created = ReceiptModel.create({
        id: this.ids.next(),
        companyId: input.companyId,
        docNo: docNo.docNo,
        customerPartyId: input.customerPartyId,
        receiptDate: input.receiptDate,
        method: input.method,
        amount,
        reference: input.reference ?? null,
        note: input.note ?? null,
        actorId: input.actorId,
        now,
      });
      if (!created.ok) {
        return fail(created.error);
      }
      await this.receipts.insert(tx, created.value);
      await this.audit.append(tx, {
        id: this.ids.next(),
        companyId: input.companyId,
        actorId: input.actorId,
        action: 'arap.receipt.created',
        entityType: 'receipt',
        entityId: created.value.snapshot.id,
        before: null,
        after: {
          docNo: created.value.snapshot.docNo,
          customerPartyId: created.value.snapshot.customerPartyId,
          receiptDate: created.value.snapshot.receiptDate,
          method: created.value.snapshot.method,
          amount: created.value.snapshot.amount.toStorageString(),
        },
        ip: input.ip,
        createdAt: now,
      });

      const reloaded = await this.receipts.findById(tx, input.companyId, created.value.snapshot.id);
      if (!reloaded) {
        throw new Error('The receipt disappeared inside its own transaction');
      }
      return ok(toReceiptView(reloaded, reloaded.allocations));
    });
  }
}

abstract class ReceiptActionUseCase {
  constructor(
    protected readonly uow: UnitOfWork,
    protected readonly receipts: ReceiptRepository,
    protected readonly audit: AuditLogRepository,
    protected readonly clock: Clock,
    protected readonly ids: IdGenerator,
  ) {}

  protected abstract readonly action: string;
  protected abstract transition(
    receipt: Receipt,
    input: { actorId: string; now: Date },
  ): Result<Receipt>;

  async execute(
    companyId: string,
    id: string,
    actorId: string,
    ip: string | null,
  ): Promise<Result<ReceiptView>> {
    const now = this.clock.now();
    return this.uow.transaction(async (tx) => {
      const row = await this.receipts.findById(tx, companyId, id);
      if (!row) {
        return failWith<ReceiptView>('ARAP.RECEIPT_NOT_FOUND', 'Receipt not found', { id });
      }
      const moved = this.transition(row.receipt, { actorId, now });
      if (!moved.ok) {
        return fail(moved.error);
      }
      const saved = await this.receipts.update(tx, moved.value);
      if (!saved) {
        return failWith<ReceiptView>(
          'ARAP.VERSION_CONFLICT',
          'This receipt was changed by somebody else; reload and try again',
        );
      }
      await this.audit.append(tx, {
        id: this.ids.next(),
        companyId,
        actorId,
        action: this.action,
        entityType: 'receipt',
        entityId: id,
        before: { status: row.receipt.snapshot.status },
        after: { status: moved.value.snapshot.status },
        ip,
        createdAt: now,
      });

      const reloaded = await this.receipts.findById(tx, companyId, id);
      if (!reloaded) {
        throw new Error('The receipt disappeared inside its own transaction');
      }
      return ok(toReceiptView(reloaded, reloaded.allocations));
    });
  }
}

export class SubmitReceiptUseCase extends ReceiptActionUseCase {
  protected readonly action = 'arap.receipt.submitted';
  protected transition(receipt: Receipt, input: { actorId: string; now: Date }) {
    return receipt.submit(input);
  }
}

export class ApproveReceiptUseCase extends ReceiptActionUseCase {
  protected readonly action = 'arap.receipt.approved';
  protected transition(receipt: Receipt, input: { actorId: string; now: Date }) {
    return receipt.approve(input);
  }
}

export class CancelReceiptUseCase extends ReceiptActionUseCase {
  protected readonly action = 'arap.receipt.cancelled';
  protected transition(receipt: Receipt, input: { actorId: string; now: Date }) {
    return receipt.cancel(input);
  }
}

export interface PostReceiptInput {
  readonly companyId: string;
  readonly id: string;
  readonly actorId: string;
  readonly ip: string | null;
}

/**
 * Posts a receipt: rule 7 debits the bank or cash account and credits the
 * receivable for the whole amount. Which invoices it settles is a later,
 * separate act (allocation).
 */
export class PostReceiptUseCase {
  constructor(
    private readonly uow: UnitOfWork,
    private readonly receipts: ReceiptRepository,
    private readonly allocations: AllocationRepository,
    private readonly posting: PostingService,
    private readonly reverser: JournalReverser,
    private readonly companies: CompanyRepository,
    private readonly audit: AuditLogRepository,
    private readonly clock: Clock,
    private readonly ids: IdGenerator,
  ) {}

  async execute(input: PostReceiptInput): Promise<Result<ReceiptView>> {
    const now = this.clock.now();
    return this.uow.transaction(async (tx) => {
      const row = await this.receipts.findById(tx, input.companyId, input.id);
      if (!row) {
        return failWith<ReceiptView>('ARAP.RECEIPT_NOT_FOUND', 'Receipt not found', {
          id: input.id,
        });
      }
      const receipt = row.receipt;
      const props = receipt.snapshot;
      if (props.status !== 'approved') {
        return failWith<ReceiptView>(
          'ARAP.INVALID_STATE',
          'Only an approved receipt can be posted',
          { status: props.status },
        );
      }

      if (props.reversalOfId !== null) {
        return this.postReversal(tx, receipt, input);
      }

      const entry = await this.posting.post(tx, {
        companyId: input.companyId,
        entryDate: props.receiptDate,
        memo: `Receipt ${props.docNo}`,
        sourceType: 'receipt',
        sourceId: props.id,
        sourceEvent: 'posted',
        event: {
          type: 'receipt',
          amount: props.amount,
          bankKey: bankKeyOf(props.method),
          partyId: props.customerPartyId,
        },
        actorId: input.actorId,
        ip: input.ip,
      });
      if (!entry.ok) {
        return fail(entry.error);
      }

      const moved = receipt.post({ actorId: input.actorId, now });
      if (!moved.ok) {
        return fail(moved.error);
      }
      const saved = await this.receipts.update(tx, moved.value);
      if (!saved) {
        return failWith<ReceiptView>(
          'ARAP.VERSION_CONFLICT',
          'This receipt was changed by somebody else; reload and try again',
        );
      }

      await this.audit.append(tx, {
        id: this.ids.next(),
        companyId: input.companyId,
        actorId: input.actorId,
        action: 'arap.receipt.posted',
        entityType: 'receipt',
        entityId: props.id,
        before: { status: props.status },
        after: {
          status: 'posted',
          docNo: props.docNo,
          journalEntryId: entry.value.entry?.id ?? null,
        },
        ip: input.ip,
        createdAt: now,
      });

      const reloaded = await this.receipts.findById(tx, input.companyId, props.id);
      if (!reloaded) {
        throw new Error('The receipt disappeared inside its own transaction');
      }
      return ok(toReceiptView(reloaded, reloaded.allocations));
    });
  }

  /**
   * Posts the document that reverses a receipt.
   *
   * The journal entry is reversed and the original is marked reversed. A
   * receipt something has been allocated against cannot be reversed until its
   * allocations are undone, so no settled invoice is left behind.
   */
  private async postReversal(
    tx: Tx,
    reversal: Receipt,
    input: PostReceiptInput,
  ): Promise<Result<ReceiptView>> {
    const now = this.clock.now();
    const props = reversal.snapshot;
    const originalId = props.reversalOfId as string;

    const originalRow = await this.receipts.findById(tx, input.companyId, originalId);
    if (!originalRow) {
      return failWith<ReceiptView>(
        'ARAP.RECEIPT_NOT_FOUND',
        'The receipt this document reverses no longer exists',
        { id: originalId },
      );
    }
    const original = originalRow.receipt;
    if (original.snapshot.status !== 'posted') {
      return failWith<ReceiptView>('ARAP.INVALID_STATE', 'Only a posted receipt can be reversed', {
        status: original.snapshot.status,
      });
    }

    const allocated = await this.allocations.sumByReceipt(
      tx,
      input.companyId,
      original.snapshot.id,
      original.snapshot.currency,
    );
    if (!allocated.isZero()) {
      return failWith<ReceiptView>(
        'ARAP.RECEIPT_HAS_ALLOCATIONS',
        'This receipt has allocations; undo them before reversing it',
        { docNo: original.snapshot.docNo, allocated: allocated.toStorageString() },
      );
    }

    const company = await this.companies.findById(tx, input.companyId);
    if (!company) {
      return failWith<ReceiptView>('ORG.COMPANY_NOT_FOUND', 'Company not found');
    }
    const entry = await this.reverser.reverseBySource(tx, {
      companyId: input.companyId,
      sourceType: 'receipt',
      sourceId: original.snapshot.id,
      sourceEvent: 'posted',
      entryDate: businessDate(now, company.timezone),
      reason: props.note ?? `Reversal of ${original.snapshot.docNo}`,
      actorId: input.actorId,
      ip: input.ip,
      now,
    });
    if (!entry.ok) {
      return fail(entry.error);
    }

    const marked = original.markReversed({ actorId: input.actorId, now });
    if (!marked.ok) {
      return fail(marked.error);
    }
    const originalSaved = await this.receipts.update(tx, marked.value);
    if (!originalSaved) {
      return failWith<ReceiptView>(
        'ARAP.VERSION_CONFLICT',
        'This receipt was changed by somebody else; reload and try again',
      );
    }

    const moved = reversal.post({ actorId: input.actorId, now });
    if (!moved.ok) {
      return fail(moved.error);
    }
    const saved = await this.receipts.update(tx, moved.value);
    if (!saved) {
      return failWith<ReceiptView>(
        'ARAP.VERSION_CONFLICT',
        'This receipt was changed by somebody else; reload and try again',
      );
    }

    await this.audit.append(tx, {
      id: this.ids.next(),
      companyId: input.companyId,
      actorId: input.actorId,
      action: 'arap.receipt.reversed',
      entityType: 'receipt',
      entityId: original.snapshot.id,
      before: { status: 'posted' },
      after: {
        status: 'reversed',
        reversalId: props.id,
        reversalDocNo: props.docNo,
        journalEntryId: entry.value,
      },
      ip: input.ip,
      createdAt: now,
    });

    const reloaded = await this.receipts.findById(tx, input.companyId, props.id);
    if (!reloaded) {
      throw new Error('The receipt disappeared inside its own transaction');
    }
    return ok(toReceiptView(reloaded, reloaded.allocations));
  }
}

export interface ReverseReceiptInput {
  readonly companyId: string;
  readonly id: string;
  readonly actorId: string;
  readonly ip: string | null;
  readonly reason?: string | undefined;
  /** Business date for the reversal document; defaults to today. */
  readonly date?: string | undefined;
}

/** Opens the reversing document for a posted receipt. */
export class ReverseReceiptUseCase {
  constructor(
    private readonly uow: UnitOfWork,
    private readonly receipts: ReceiptRepository,
    private readonly allocations: AllocationRepository,
    private readonly companies: CompanyRepository,
    private readonly sequences: DocumentSequenceRepository,
    private readonly audit: AuditLogRepository,
    private readonly clock: Clock,
    private readonly ids: IdGenerator,
  ) {}

  async execute(input: ReverseReceiptInput): Promise<Result<ReceiptView>> {
    const now = this.clock.now();
    return this.uow.transaction(async (tx) => {
      const row = await this.receipts.findById(tx, input.companyId, input.id);
      if (!row) {
        return failWith<ReceiptView>('ARAP.RECEIPT_NOT_FOUND', 'Receipt not found', {
          id: input.id,
        });
      }
      if (row.receipt.snapshot.status !== 'posted') {
        return failWith<ReceiptView>(
          'ARAP.RECEIPT_NOT_POSTED',
          'Only a posted receipt can be reversed',
          { status: row.receipt.snapshot.status },
        );
      }
      const allocated = await this.allocations.sumByReceipt(
        tx,
        input.companyId,
        row.receipt.snapshot.id,
        row.receipt.snapshot.currency,
      );
      if (!allocated.isZero()) {
        return failWith<ReceiptView>(
          'ARAP.RECEIPT_HAS_ALLOCATIONS',
          'This receipt has allocations; undo them before reversing it',
          { docNo: row.receipt.snapshot.docNo, allocated: allocated.toStorageString() },
        );
      }

      const company = await this.companies.findById(tx, input.companyId);
      if (!company) {
        return failWith<ReceiptView>('ORG.COMPANY_NOT_FOUND', 'Company not found');
      }
      const reversalDate = input.date ?? businessDate(now, company.timezone);

      const docNo = await this.sequences.allocate(tx, {
        companyId: input.companyId,
        docType: 'receipt',
        periodKey: periodKeyOf(reversalDate),
        prefix: 'RC',
        padding: 4,
      });

      const created = ReceiptModel.createReversal(row.receipt, {
        id: this.ids.next(),
        docNo: docNo.docNo,
        receiptDate: reversalDate,
        note: input.reason?.trim() || `Reversal of ${row.receipt.snapshot.docNo}`,
        actorId: input.actorId,
        now,
      });
      if (!created.ok) {
        return fail(created.error);
      }
      await this.receipts.insert(tx, created.value);
      await this.audit.append(tx, {
        id: this.ids.next(),
        companyId: input.companyId,
        actorId: input.actorId,
        action: 'arap.receipt.reversal_created',
        entityType: 'receipt',
        entityId: created.value.snapshot.id,
        before: null,
        after: {
          docNo: created.value.snapshot.docNo,
          reversalOfId: row.receipt.snapshot.id,
          reversalOfDocNo: row.receipt.snapshot.docNo,
        },
        ip: input.ip,
        createdAt: now,
      });

      const reloaded = await this.receipts.findById(tx, input.companyId, created.value.snapshot.id);
      if (!reloaded) {
        throw new Error('The reversal disappeared inside its own transaction');
      }
      return ok(toReceiptView(reloaded, reloaded.allocations));
    });
  }
}

export class ListReceiptsUseCase {
  constructor(
    private readonly uow: UnitOfWork,
    private readonly receipts: ReceiptRepository,
  ) {}

  async execute(companyId: string, query: ListReceiptsQuery): Promise<ReceiptView[]> {
    const rows = await this.uow.transaction((tx) =>
      this.receipts.list(tx, companyId, {
        status: query.status,
        customerPartyId: query.customerPartyId,
        limit: query.limit,
      }),
    );
    return rows.map((row) => toReceiptView(row));
  }
}

export class GetReceiptUseCase {
  constructor(
    private readonly uow: UnitOfWork,
    private readonly receipts: ReceiptRepository,
  ) {}

  async execute(companyId: string, id: string): Promise<Result<ReceiptView>> {
    return this.uow.transaction(async (tx) => {
      const row = await this.receipts.findById(tx, companyId, id);
      if (!row) {
        return failWith<ReceiptView>('ARAP.RECEIPT_NOT_FOUND', 'Receipt not found', { id });
      }
      return ok(toReceiptView(row, row.allocations));
    });
  }
}

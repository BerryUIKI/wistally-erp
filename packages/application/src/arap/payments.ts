import type { CreatePaymentRequest, ListPaymentsQuery, PaymentView } from '@wistally/contracts';
import type {
  AllocationRepository,
  AuditLogRepository,
  CompanyRepository,
  DocumentSequenceRepository,
  PartyRepository,
  Payment,
  PaymentAllocationRow,
  PaymentListRow,
  PaymentRepository,
} from '@wistally/domain';
import { Payment as PaymentModel, bankKeyOf } from '@wistally/domain';
import type { Clock, IdGenerator, Result, Tx, UnitOfWork } from '@wistally/kernel';
import { Money, businessDate, fail, failWith, ok } from '@wistally/kernel';

import { periodKeyOf } from '../accounting/journals.js';
import type { PostingService } from '../accounting/posting.js';
import type { JournalReverser } from '../accounting/reversal-service.js';

export interface CreatePaymentInput extends CreatePaymentRequest {
  readonly companyId: string;
  readonly actorId: string;
  readonly ip: string | null;
}

export function toPaymentView(
  row: PaymentListRow,
  allocations: readonly PaymentAllocationRow[] = [],
): PaymentView {
  const props = row.payment.snapshot;
  return {
    id: props.id,
    docNo: props.docNo,
    supplierPartyId: props.supplierPartyId,
    supplierCode: row.supplierCode,
    supplierName: row.supplierName,
    paymentDate: props.paymentDate,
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

export class CreatePaymentUseCase {
  constructor(
    private readonly uow: UnitOfWork,
    private readonly payments: PaymentRepository,
    private readonly parties: PartyRepository,
    private readonly companies: CompanyRepository,
    private readonly sequences: DocumentSequenceRepository,
    private readonly audit: AuditLogRepository,
    private readonly clock: Clock,
    private readonly ids: IdGenerator,
  ) {}

  async execute(input: CreatePaymentInput): Promise<Result<PaymentView>> {
    const now = this.clock.now();
    return this.uow.transaction(async (tx) => {
      const company = await this.companies.findById(tx, input.companyId);
      if (!company) {
        return failWith<PaymentView>('ORG.COMPANY_NOT_FOUND', 'Company not found');
      }
      const supplier = await this.parties.findById(tx, input.companyId, input.supplierPartyId);
      if (!supplier) {
        return failWith<PaymentView>('PARTY.PARTY_NOT_FOUND', 'Supplier not found');
      }
      if (!supplier.hasRole('supplier')) {
        return failWith<PaymentView>(
          'ARAP.PARTY_NOT_SUPPLIER',
          'That partner does not hold the supplier role',
          { partyId: input.supplierPartyId },
        );
      }

      let amount: Money;
      try {
        amount = Money.fromString(input.amount, company.baseCurrency);
      } catch {
        return failWith<PaymentView>('ARAP.INVALID_AMOUNT', 'Use a decimal payment amount');
      }

      const docNo = await this.sequences.allocate(tx, {
        companyId: input.companyId,
        docType: 'payment',
        periodKey: periodKeyOf(input.paymentDate),
        prefix: 'PY',
        padding: 4,
      });

      const created = PaymentModel.create({
        id: this.ids.next(),
        companyId: input.companyId,
        docNo: docNo.docNo,
        supplierPartyId: input.supplierPartyId,
        paymentDate: input.paymentDate,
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
      await this.payments.insert(tx, created.value);
      await this.audit.append(tx, {
        id: this.ids.next(),
        companyId: input.companyId,
        actorId: input.actorId,
        action: 'arap.payment.created',
        entityType: 'payment',
        entityId: created.value.snapshot.id,
        before: null,
        after: {
          docNo: created.value.snapshot.docNo,
          supplierPartyId: created.value.snapshot.supplierPartyId,
          paymentDate: created.value.snapshot.paymentDate,
          method: created.value.snapshot.method,
          amount: created.value.snapshot.amount.toStorageString(),
        },
        ip: input.ip,
        createdAt: now,
      });

      const reloaded = await this.payments.findById(tx, input.companyId, created.value.snapshot.id);
      if (!reloaded) {
        throw new Error('The payment disappeared inside its own transaction');
      }
      return ok(toPaymentView(reloaded, reloaded.allocations));
    });
  }
}

abstract class PaymentActionUseCase {
  constructor(
    protected readonly uow: UnitOfWork,
    protected readonly payments: PaymentRepository,
    protected readonly audit: AuditLogRepository,
    protected readonly clock: Clock,
    protected readonly ids: IdGenerator,
  ) {}

  protected abstract readonly action: string;
  protected abstract transition(
    payment: Payment,
    input: { actorId: string; now: Date },
  ): Result<Payment>;

  async execute(
    companyId: string,
    id: string,
    actorId: string,
    ip: string | null,
  ): Promise<Result<PaymentView>> {
    const now = this.clock.now();
    return this.uow.transaction(async (tx) => {
      const row = await this.payments.findById(tx, companyId, id);
      if (!row) {
        return failWith<PaymentView>('ARAP.PAYMENT_NOT_FOUND', 'Payment not found', { id });
      }
      const moved = this.transition(row.payment, { actorId, now });
      if (!moved.ok) {
        return fail(moved.error);
      }
      const saved = await this.payments.update(tx, moved.value);
      if (!saved) {
        return failWith<PaymentView>(
          'ARAP.VERSION_CONFLICT',
          'This payment was changed by somebody else; reload and try again',
        );
      }
      await this.audit.append(tx, {
        id: this.ids.next(),
        companyId,
        actorId,
        action: this.action,
        entityType: 'payment',
        entityId: id,
        before: { status: row.payment.snapshot.status },
        after: { status: moved.value.snapshot.status },
        ip,
        createdAt: now,
      });

      const reloaded = await this.payments.findById(tx, companyId, id);
      if (!reloaded) {
        throw new Error('The payment disappeared inside its own transaction');
      }
      return ok(toPaymentView(reloaded, reloaded.allocations));
    });
  }
}

export class SubmitPaymentUseCase extends PaymentActionUseCase {
  protected readonly action = 'arap.payment.submitted';
  protected transition(payment: Payment, input: { actorId: string; now: Date }) {
    return payment.submit(input);
  }
}

export class ApprovePaymentUseCase extends PaymentActionUseCase {
  protected readonly action = 'arap.payment.approved';
  protected transition(payment: Payment, input: { actorId: string; now: Date }) {
    return payment.approve(input);
  }
}

export class CancelPaymentUseCase extends PaymentActionUseCase {
  protected readonly action = 'arap.payment.cancelled';
  protected transition(payment: Payment, input: { actorId: string; now: Date }) {
    return payment.cancel(input);
  }
}

export interface PostPaymentInput {
  readonly companyId: string;
  readonly id: string;
  readonly actorId: string;
  readonly ip: string | null;
}

/** Posts a payment: rule 8 debits the payable and credits the bank or cash. */
export class PostPaymentUseCase {
  constructor(
    private readonly uow: UnitOfWork,
    private readonly payments: PaymentRepository,
    private readonly allocations: AllocationRepository,
    private readonly posting: PostingService,
    private readonly reverser: JournalReverser,
    private readonly companies: CompanyRepository,
    private readonly audit: AuditLogRepository,
    private readonly clock: Clock,
    private readonly ids: IdGenerator,
  ) {}

  async execute(input: PostPaymentInput): Promise<Result<PaymentView>> {
    const now = this.clock.now();
    return this.uow.transaction(async (tx) => {
      const row = await this.payments.findById(tx, input.companyId, input.id);
      if (!row) {
        return failWith<PaymentView>('ARAP.PAYMENT_NOT_FOUND', 'Payment not found', {
          id: input.id,
        });
      }
      const payment = row.payment;
      const props = payment.snapshot;
      if (props.status !== 'approved') {
        return failWith<PaymentView>(
          'ARAP.INVALID_STATE',
          'Only an approved payment can be posted',
          { status: props.status },
        );
      }

      if (props.reversalOfId !== null) {
        return this.postReversal(tx, payment, input);
      }

      const entry = await this.posting.post(tx, {
        companyId: input.companyId,
        entryDate: props.paymentDate,
        memo: `Payment ${props.docNo}`,
        sourceType: 'payment',
        sourceId: props.id,
        sourceEvent: 'posted',
        event: {
          type: 'payment',
          amount: props.amount,
          bankKey: bankKeyOf(props.method),
          partyId: props.supplierPartyId,
        },
        actorId: input.actorId,
        ip: input.ip,
      });
      if (!entry.ok) {
        return fail(entry.error);
      }

      const moved = payment.post({ actorId: input.actorId, now });
      if (!moved.ok) {
        return fail(moved.error);
      }
      const saved = await this.payments.update(tx, moved.value);
      if (!saved) {
        return failWith<PaymentView>(
          'ARAP.VERSION_CONFLICT',
          'This payment was changed by somebody else; reload and try again',
        );
      }

      await this.audit.append(tx, {
        id: this.ids.next(),
        companyId: input.companyId,
        actorId: input.actorId,
        action: 'arap.payment.posted',
        entityType: 'payment',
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

      const reloaded = await this.payments.findById(tx, input.companyId, props.id);
      if (!reloaded) {
        throw new Error('The payment disappeared inside its own transaction');
      }
      return ok(toPaymentView(reloaded, reloaded.allocations));
    });
  }

  private async postReversal(
    tx: Tx,
    reversal: Payment,
    input: PostPaymentInput,
  ): Promise<Result<PaymentView>> {
    const now = this.clock.now();
    const props = reversal.snapshot;
    const originalId = props.reversalOfId as string;

    const originalRow = await this.payments.findById(tx, input.companyId, originalId);
    if (!originalRow) {
      return failWith<PaymentView>(
        'ARAP.PAYMENT_NOT_FOUND',
        'The payment this document reverses no longer exists',
        { id: originalId },
      );
    }
    const original = originalRow.payment;
    if (original.snapshot.status !== 'posted') {
      return failWith<PaymentView>('ARAP.INVALID_STATE', 'Only a posted payment can be reversed', {
        status: original.snapshot.status,
      });
    }

    const allocated = await this.allocations.sumByPayment(
      tx,
      input.companyId,
      original.snapshot.id,
      original.snapshot.currency,
    );
    if (!allocated.isZero()) {
      return failWith<PaymentView>(
        'ARAP.PAYMENT_HAS_ALLOCATIONS',
        'This payment has allocations; undo them before reversing it',
        { docNo: original.snapshot.docNo, allocated: allocated.toStorageString() },
      );
    }

    const company = await this.companies.findById(tx, input.companyId);
    if (!company) {
      return failWith<PaymentView>('ORG.COMPANY_NOT_FOUND', 'Company not found');
    }
    const entry = await this.reverser.reverseBySource(tx, {
      companyId: input.companyId,
      sourceType: 'payment',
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
    const originalSaved = await this.payments.update(tx, marked.value);
    if (!originalSaved) {
      return failWith<PaymentView>(
        'ARAP.VERSION_CONFLICT',
        'This payment was changed by somebody else; reload and try again',
      );
    }

    const moved = reversal.post({ actorId: input.actorId, now });
    if (!moved.ok) {
      return fail(moved.error);
    }
    const saved = await this.payments.update(tx, moved.value);
    if (!saved) {
      return failWith<PaymentView>(
        'ARAP.VERSION_CONFLICT',
        'This payment was changed by somebody else; reload and try again',
      );
    }

    await this.audit.append(tx, {
      id: this.ids.next(),
      companyId: input.companyId,
      actorId: input.actorId,
      action: 'arap.payment.reversed',
      entityType: 'payment',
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

    const reloaded = await this.payments.findById(tx, input.companyId, props.id);
    if (!reloaded) {
      throw new Error('The payment disappeared inside its own transaction');
    }
    return ok(toPaymentView(reloaded, reloaded.allocations));
  }
}

export interface ReversePaymentInput {
  readonly companyId: string;
  readonly id: string;
  readonly actorId: string;
  readonly ip: string | null;
  readonly reason?: string | undefined;
  /** Business date for the reversal document; defaults to today. */
  readonly date?: string | undefined;
}

/** Opens the reversing document for a posted payment. */
export class ReversePaymentUseCase {
  constructor(
    private readonly uow: UnitOfWork,
    private readonly payments: PaymentRepository,
    private readonly allocations: AllocationRepository,
    private readonly companies: CompanyRepository,
    private readonly sequences: DocumentSequenceRepository,
    private readonly audit: AuditLogRepository,
    private readonly clock: Clock,
    private readonly ids: IdGenerator,
  ) {}

  async execute(input: ReversePaymentInput): Promise<Result<PaymentView>> {
    const now = this.clock.now();
    return this.uow.transaction(async (tx) => {
      const row = await this.payments.findById(tx, input.companyId, input.id);
      if (!row) {
        return failWith<PaymentView>('ARAP.PAYMENT_NOT_FOUND', 'Payment not found', {
          id: input.id,
        });
      }
      if (row.payment.snapshot.status !== 'posted') {
        return failWith<PaymentView>(
          'ARAP.PAYMENT_NOT_POSTED',
          'Only a posted payment can be reversed',
          { status: row.payment.snapshot.status },
        );
      }
      const allocated = await this.allocations.sumByPayment(
        tx,
        input.companyId,
        row.payment.snapshot.id,
        row.payment.snapshot.currency,
      );
      if (!allocated.isZero()) {
        return failWith<PaymentView>(
          'ARAP.PAYMENT_HAS_ALLOCATIONS',
          'This payment has allocations; undo them before reversing it',
          { docNo: row.payment.snapshot.docNo, allocated: allocated.toStorageString() },
        );
      }

      const company = await this.companies.findById(tx, input.companyId);
      if (!company) {
        return failWith<PaymentView>('ORG.COMPANY_NOT_FOUND', 'Company not found');
      }
      const reversalDate = input.date ?? businessDate(now, company.timezone);

      const docNo = await this.sequences.allocate(tx, {
        companyId: input.companyId,
        docType: 'payment',
        periodKey: periodKeyOf(reversalDate),
        prefix: 'PY',
        padding: 4,
      });

      const created = PaymentModel.createReversal(row.payment, {
        id: this.ids.next(),
        docNo: docNo.docNo,
        paymentDate: reversalDate,
        note: input.reason?.trim() || `Reversal of ${row.payment.snapshot.docNo}`,
        actorId: input.actorId,
        now,
      });
      if (!created.ok) {
        return fail(created.error);
      }
      await this.payments.insert(tx, created.value);
      await this.audit.append(tx, {
        id: this.ids.next(),
        companyId: input.companyId,
        actorId: input.actorId,
        action: 'arap.payment.reversal_created',
        entityType: 'payment',
        entityId: created.value.snapshot.id,
        before: null,
        after: {
          docNo: created.value.snapshot.docNo,
          reversalOfId: row.payment.snapshot.id,
          reversalOfDocNo: row.payment.snapshot.docNo,
        },
        ip: input.ip,
        createdAt: now,
      });

      const reloaded = await this.payments.findById(tx, input.companyId, created.value.snapshot.id);
      if (!reloaded) {
        throw new Error('The reversal disappeared inside its own transaction');
      }
      return ok(toPaymentView(reloaded, reloaded.allocations));
    });
  }
}

export class ListPaymentsUseCase {
  constructor(
    private readonly uow: UnitOfWork,
    private readonly payments: PaymentRepository,
  ) {}

  async execute(companyId: string, query: ListPaymentsQuery): Promise<PaymentView[]> {
    const rows = await this.uow.transaction((tx) =>
      this.payments.list(tx, companyId, {
        status: query.status,
        supplierPartyId: query.supplierPartyId,
        limit: query.limit,
      }),
    );
    return rows.map((row) => toPaymentView(row));
  }
}

export class GetPaymentUseCase {
  constructor(
    private readonly uow: UnitOfWork,
    private readonly payments: PaymentRepository,
  ) {}

  async execute(companyId: string, id: string): Promise<Result<PaymentView>> {
    return this.uow.transaction(async (tx) => {
      const row = await this.payments.findById(tx, companyId, id);
      if (!row) {
        return failWith<PaymentView>('ARAP.PAYMENT_NOT_FOUND', 'Payment not found', { id });
      }
      return ok(toPaymentView(row, row.allocations));
    });
  }
}

import type {
  CreateSalesInvoiceRequest,
  ListSalesInvoicesQuery,
  SalesInvoiceView,
} from '@wistally/contracts';
import type {
  AuditLogRepository,
  CompanyRepository,
  DeliveryRepository,
  DocumentSequenceRepository,
  OpenItemRepository,
  PartyRepository,
  SalesInvoice,
  SalesInvoiceListRow,
  SalesInvoiceRepository,
} from '@wistally/domain';
import {
  type CreateSalesInvoiceLineInput,
  OpenItem as OpenItemModel,
  SalesInvoice as SalesInvoiceModel,
  parseTaxRate,
} from '@wistally/domain';
import type { Clock, IdGenerator, Result, Tx, UnitOfWork } from '@wistally/kernel';
import { Money, Quantity, addDays, businessDate, fail, failWith, ok } from '@wistally/kernel';

import { periodKeyOf } from '../accounting/journals.js';
import type { PostingService } from '../accounting/posting.js';
import type { JournalReverser } from '../accounting/reversal-service.js';
import type { SalesOrderCommand } from './orders.js';

export interface CreateSalesInvoiceInput extends CreateSalesInvoiceRequest, SalesOrderCommand {}

export function toSalesInvoiceView(row: SalesInvoiceListRow): SalesInvoiceView {
  const props = row.invoice.snapshot;
  return {
    id: props.id,
    docNo: props.docNo,
    deliveryId: props.deliveryId,
    deliveryDocNo: row.deliveryDocNo,
    salesOrderId: props.salesOrderId,
    orderDocNo: row.orderDocNo,
    customerPartyId: props.customerPartyId,
    customerCode: row.customerCode,
    customerName: row.customerName,
    invoiceDate: props.invoiceDate,
    dueDate: props.dueDate,
    status: props.status,
    currency: props.currency,
    netAmount: props.netAmount.toStorageString(),
    taxAmount: props.taxAmount.toStorageString(),
    grossAmount: props.grossAmount.toStorageString(),
    note: props.note,
    lines: row.lines.map(({ line, itemSku, itemName, baseUomCode }) => ({
      id: line.id,
      lineNo: line.lineNo,
      deliveryLineId: line.deliveryLineId,
      salesOrderLineId: line.salesOrderLineId,
      itemId: line.itemId,
      itemSku,
      itemName,
      baseUomCode,
      quantity: line.quantity.toStorageString(),
      unitPrice: line.unitPrice.toStorageString(),
      taxRate: line.taxRate.toStorageString(),
      netAmount: line.netAmount.toStorageString(),
      taxAmount: line.taxAmount.toStorageString(),
      grossAmount: line.grossAmount.toStorageString(),
    })),
    postedAt: props.postedAt?.toISOString() ?? null,
    postedBy: props.postedBy,
    reversalOfId: props.reversalOfId,
    reversalOfDocNo: row.reversalOfDocNo,
    createdAt: props.createdAt.toISOString(),
    createdBy: props.createdBy,
    updatedAt: props.updatedAt.toISOString(),
    version: props.version,
  };
}

function auditSnapshot(invoice: SalesInvoice): Record<string, unknown> {
  const props = invoice.snapshot;
  return {
    docNo: props.docNo,
    deliveryId: props.deliveryId,
    invoiceDate: props.invoiceDate,
    dueDate: props.dueDate,
    status: props.status,
    netAmount: props.netAmount.toStorageString(),
    taxAmount: props.taxAmount.toStorageString(),
    grossAmount: props.grossAmount.toStorageString(),
    lines: props.lines.map((line) => ({
      itemId: line.itemId,
      quantity: line.quantity.toStorageString(),
      unitPrice: line.unitPrice.toStorageString(),
    })),
  };
}

export class CreateSalesInvoiceUseCase {
  constructor(
    private readonly uow: UnitOfWork,
    private readonly invoices: SalesInvoiceRepository,
    private readonly deliveries: DeliveryRepository,
    private readonly parties: PartyRepository,
    private readonly sequences: DocumentSequenceRepository,
    private readonly audit: AuditLogRepository,
    private readonly clock: Clock,
    private readonly ids: IdGenerator,
  ) {}

  async execute(input: CreateSalesInvoiceInput): Promise<Result<SalesInvoiceView>> {
    const now = this.clock.now();
    return this.uow.transaction(async (tx) => {
      const deliveryRow = await this.deliveries.findById(tx, input.companyId, input.deliveryId);
      if (!deliveryRow) {
        return failWith<SalesInvoiceView>('SALES.DELIVERY_NOT_FOUND', 'Delivery not found', {
          id: input.deliveryId,
        });
      }
      const delivery = deliveryRow.delivery;
      if (delivery.snapshot.status !== 'posted') {
        return failWith<SalesInvoiceView>(
          'SALES.DELIVERY_NOT_POSTED',
          'Only a posted delivery can be invoiced',
          { status: delivery.snapshot.status },
        );
      }

      const customer = await this.parties.findById(
        tx,
        input.companyId,
        delivery.snapshot.customerPartyId,
      );
      if (!customer) {
        return failWith<SalesInvoiceView>('PARTY.PARTY_NOT_FOUND', 'Customer not found');
      }

      const lines: CreateSalesInvoiceLineInput[] = [];
      for (const line of input.lines) {
        let quantity: Quantity;
        let unitPrice: Money;
        try {
          quantity = Quantity.fromString(line.quantity);
          unitPrice = Money.fromString(line.unitPrice, delivery.snapshot.currency);
        } catch {
          return failWith<SalesInvoiceView>(
            'SALES.INVALID_LINE',
            'Use numeric quantities and prices',
            { deliveryLineId: line.deliveryLineId },
          );
        }
        const taxRate = parseTaxRate(line.taxRate);
        if (!taxRate.ok) {
          return fail(taxRate.error);
        }
        lines.push({
          id: this.ids.next(),
          deliveryLineId: line.deliveryLineId,
          quantity,
          unitPrice,
          taxRate: taxRate.value,
        });
      }

      const dueDate =
        input.dueDate ?? addDays(input.invoiceDate, customer.snapshot.paymentTermsDays);

      const docNo = await this.sequences.allocate(tx, {
        companyId: input.companyId,
        docType: 'sales_invoice',
        periodKey: periodKeyOf(input.invoiceDate),
        prefix: 'SI',
        padding: 4,
      });

      const created = SalesInvoiceModel.create({
        id: this.ids.next(),
        companyId: input.companyId,
        docNo: docNo.docNo,
        delivery,
        invoiceDate: input.invoiceDate,
        dueDate,
        note: input.note ?? null,
        lines,
        actorId: input.actorId,
        now,
      });
      if (!created.ok) {
        return fail(created.error);
      }
      await this.invoices.insert(tx, created.value);
      await this.audit.append(tx, {
        id: this.ids.next(),
        companyId: input.companyId,
        actorId: input.actorId,
        action: 'sales.invoice.created',
        entityType: 'sales_invoice',
        entityId: created.value.snapshot.id,
        before: null,
        after: auditSnapshot(created.value),
        ip: input.ip,
        createdAt: now,
      });

      const reloaded = await this.invoices.findById(tx, input.companyId, created.value.snapshot.id);
      if (!reloaded) {
        throw new Error('The sales invoice disappeared inside its own transaction');
      }
      return ok(toSalesInvoiceView(reloaded));
    });
  }
}

abstract class SalesInvoiceActionUseCase {
  constructor(
    protected readonly uow: UnitOfWork,
    protected readonly invoices: SalesInvoiceRepository,
    protected readonly audit: AuditLogRepository,
    protected readonly clock: Clock,
    protected readonly ids: IdGenerator,
  ) {}

  protected abstract readonly action: string;
  protected abstract transition(
    invoice: SalesInvoice,
    input: { actorId: string; now: Date },
  ): Result<SalesInvoice>;

  async execute(
    companyId: string,
    id: string,
    actorId: string,
    ip: string | null,
  ): Promise<Result<SalesInvoiceView>> {
    const now = this.clock.now();
    return this.uow.transaction(async (tx) => {
      const row = await this.invoices.findById(tx, companyId, id);
      if (!row) {
        return failWith<SalesInvoiceView>('SALES.INVOICE_NOT_FOUND', 'Sales invoice not found', {
          id,
        });
      }
      const moved = this.transition(row.invoice, { actorId, now });
      if (!moved.ok) {
        return fail(moved.error);
      }
      const saved = await this.invoices.update(tx, moved.value);
      if (!saved) {
        return failWith<SalesInvoiceView>(
          'SALES.VERSION_CONFLICT',
          'This invoice was changed by somebody else; reload and try again',
        );
      }
      await this.audit.append(tx, {
        id: this.ids.next(),
        companyId,
        actorId,
        action: this.action,
        entityType: 'sales_invoice',
        entityId: id,
        before: { status: row.invoice.snapshot.status },
        after: { status: moved.value.snapshot.status },
        ip,
        createdAt: now,
      });

      const reloaded = await this.invoices.findById(tx, companyId, id);
      if (!reloaded) {
        throw new Error('The sales invoice disappeared inside its own transaction');
      }
      return ok(toSalesInvoiceView(reloaded));
    });
  }
}

export class SubmitSalesInvoiceUseCase extends SalesInvoiceActionUseCase {
  protected readonly action = 'sales.invoice.submitted';
  protected transition(invoice: SalesInvoice, input: { actorId: string; now: Date }) {
    return invoice.submit(input);
  }
}

export class ApproveSalesInvoiceUseCase extends SalesInvoiceActionUseCase {
  protected readonly action = 'sales.invoice.approved';
  protected transition(invoice: SalesInvoice, input: { actorId: string; now: Date }) {
    return invoice.approve(input);
  }
}

export class CancelSalesInvoiceUseCase extends SalesInvoiceActionUseCase {
  protected readonly action = 'sales.invoice.cancelled';
  protected transition(invoice: SalesInvoice, input: { actorId: string; now: Date }) {
    return invoice.cancel(input);
  }
}

export interface PostSalesInvoiceInput {
  readonly companyId: string;
  readonly id: string;
  readonly actorId: string;
  readonly ip: string | null;
}

/**
 * Posts an invoice: revenue and output tax in the ledger, the delivery's
 * invoiced quantities, and the receivable open item — in one transaction.
 *
 * The delivery row is locked before anything is written and the over-invoice
 * check runs again under that lock, so two invoices against one delivery cannot
 * both claim the same quantity.
 */
export class PostSalesInvoiceUseCase {
  constructor(
    private readonly uow: UnitOfWork,
    private readonly invoices: SalesInvoiceRepository,
    private readonly deliveries: DeliveryRepository,
    private readonly openItems: OpenItemRepository,
    private readonly posting: PostingService,
    private readonly reverser: JournalReverser,
    private readonly companies: CompanyRepository,
    private readonly audit: AuditLogRepository,
    private readonly clock: Clock,
    private readonly ids: IdGenerator,
  ) {}

  async execute(input: PostSalesInvoiceInput): Promise<Result<SalesInvoiceView>> {
    const now = this.clock.now();
    return this.uow.transaction(async (tx) => {
      const row = await this.invoices.findById(tx, input.companyId, input.id);
      if (!row) {
        return failWith<SalesInvoiceView>('SALES.INVOICE_NOT_FOUND', 'Sales invoice not found', {
          id: input.id,
        });
      }
      const invoice = row.invoice;
      const props = invoice.snapshot;
      if (props.status !== 'approved') {
        return failWith<SalesInvoiceView>(
          'SALES.INVALID_STATE',
          'Only an approved invoice can be posted',
          { status: props.status },
        );
      }

      if (props.reversalOfId !== null) {
        return this.postReversal(tx, invoice, input);
      }

      const delivery = await this.deliveries.lockById(tx, input.companyId, props.deliveryId);
      if (!delivery) {
        return failWith<SalesInvoiceView>('SALES.DELIVERY_NOT_FOUND', 'Delivery not found', {
          id: props.deliveryId,
        });
      }
      const invoiced = delivery.recordInvoice(
        props.lines.map((line) => ({
          lineId: line.deliveryLineId,
          quantity: line.quantity,
        })),
        { actorId: input.actorId, now },
      );
      if (!invoiced.ok) {
        return fail(invoiced.error);
      }

      const entry = await this.posting.post(tx, {
        companyId: input.companyId,
        entryDate: props.invoiceDate,
        memo: `Sales invoice ${props.docNo}`,
        sourceType: 'sales_invoice',
        sourceId: props.id,
        sourceEvent: 'posted',
        event: {
          type: 'salesInvoice',
          net: props.netAmount,
          tax: props.taxAmount,
          partyId: props.customerPartyId,
        },
        actorId: input.actorId,
        ip: input.ip,
      });
      if (!entry.ok) {
        return fail(entry.error);
      }

      const savedDelivery = await this.deliveries.update(tx, invoiced.value);
      if (!savedDelivery) {
        return failWith<SalesInvoiceView>(
          'SALES.VERSION_CONFLICT',
          'This delivery was changed by somebody else; reload and try again',
        );
      }

      const openItem = OpenItemModel.create({
        id: this.ids.next(),
        companyId: input.companyId,
        partyId: props.customerPartyId,
        type: 'receivable',
        sourceType: 'sales_invoice',
        sourceId: props.id,
        sourceNo: props.docNo,
        docDate: props.invoiceDate,
        dueDate: props.dueDate,
        currency: props.currency,
        totalAmount: props.grossAmount,
        actorId: input.actorId,
        now,
      });
      if (!openItem.ok) {
        return fail(openItem.error);
      }
      await this.openItems.insert(tx, openItem.value);

      const moved = invoice.post({ actorId: input.actorId, now });
      if (!moved.ok) {
        return fail(moved.error);
      }
      const saved = await this.invoices.update(tx, moved.value);
      if (!saved) {
        return failWith<SalesInvoiceView>(
          'SALES.VERSION_CONFLICT',
          'This invoice was changed by somebody else; reload and try again',
        );
      }

      await this.audit.append(tx, {
        id: this.ids.next(),
        companyId: input.companyId,
        actorId: input.actorId,
        action: 'sales.invoice.posted',
        entityType: 'sales_invoice',
        entityId: props.id,
        before: { status: props.status },
        after: {
          status: 'posted',
          journalEntryId: entry.value.entry?.id ?? null,
          openItemId: openItem.value.snapshot.id,
          docNo: props.docNo,
        },
        ip: input.ip,
        createdAt: now,
      });

      const reloaded = await this.invoices.findById(tx, input.companyId, props.id);
      if (!reloaded) {
        throw new Error('The sales invoice disappeared inside its own transaction');
      }
      return ok(toSalesInvoiceView(reloaded));
    });
  }
  /**
   * Posts the document that reverses an invoice.
   *
   * The journal entry is reversed, the receivable the invoice opened is
   * removed, and the invoiced quantities go back to the delivery so the goods
   * can be invoiced again. An invoice something has been settled against, or
   * whose delivery has returns, cannot be reversed.
   */
  private async postReversal(
    tx: Tx,
    reversal: SalesInvoice,
    input: PostSalesInvoiceInput,
  ): Promise<Result<SalesInvoiceView>> {
    const now = this.clock.now();
    const props = reversal.snapshot;
    const originalId = props.reversalOfId as string;

    const originalRow = await this.invoices.findById(tx, input.companyId, originalId);
    if (!originalRow) {
      return failWith<SalesInvoiceView>(
        'SALES.INVOICE_NOT_FOUND',
        'The invoice this document reverses no longer exists',
        { id: originalId },
      );
    }
    const original = originalRow.invoice;
    if (original.snapshot.status !== 'posted') {
      return failWith<SalesInvoiceView>(
        'SALES.INVALID_STATE',
        'Only a posted invoice can be reversed',
        {
          status: original.snapshot.status,
        },
      );
    }

    const openItem = await this.openItems.findBySource(
      tx,
      input.companyId,
      'sales_invoice',
      original.snapshot.id,
    );
    if (openItem && openItem.snapshot.status !== 'open') {
      return failWith<SalesInvoiceView>(
        'SALES.INVOICE_SETTLED',
        'This invoice has been settled; undo the settlement first',
        { docNo: original.snapshot.docNo, status: openItem.snapshot.status },
      );
    }

    const delivery = await this.deliveries.lockById(
      tx,
      input.companyId,
      original.snapshot.deliveryId,
    );
    if (!delivery) {
      return failWith<SalesInvoiceView>('SALES.DELIVERY_NOT_FOUND', 'Delivery not found', {
        id: original.snapshot.deliveryId,
      });
    }
    if (delivery.snapshot.lines.some((line) => !line.returnedQuantity.isZero())) {
      return failWith<SalesInvoiceView>(
        'SALES.INVOICE_RETURNED',
        'Returns have been posted against this delivery; the invoice cannot be reversed',
        { docNo: original.snapshot.docNo },
      );
    }
    const released = delivery.releaseInvoice(
      original.snapshot.lines.map((line) => ({
        lineId: line.deliveryLineId,
        quantity: line.quantity,
      })),
      { actorId: input.actorId, now },
    );
    if (!released.ok) {
      return fail(released.error);
    }
    const savedDelivery = await this.deliveries.update(tx, released.value);
    if (!savedDelivery) {
      return failWith<SalesInvoiceView>(
        'SALES.VERSION_CONFLICT',
        'This delivery was changed by somebody else; reload and try again',
      );
    }

    if (openItem) {
      await this.openItems.deleteBySource(
        tx,
        input.companyId,
        'sales_invoice',
        original.snapshot.id,
      );
    }

    const company = await this.companies.findById(tx, input.companyId);
    if (!company) {
      return failWith<SalesInvoiceView>('ORG.COMPANY_NOT_FOUND', 'Company not found');
    }
    const entry = await this.reverser.reverseBySource(tx, {
      companyId: input.companyId,
      sourceType: 'sales_invoice',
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
    const originalSaved = await this.invoices.update(tx, marked.value);
    if (!originalSaved) {
      return failWith<SalesInvoiceView>(
        'SALES.VERSION_CONFLICT',
        'This invoice was changed by somebody else; reload and try again',
      );
    }

    const moved = reversal.post({ actorId: input.actorId, now });
    if (!moved.ok) {
      return fail(moved.error);
    }
    const saved = await this.invoices.update(tx, moved.value);
    if (!saved) {
      return failWith<SalesInvoiceView>(
        'SALES.VERSION_CONFLICT',
        'This invoice was changed by somebody else; reload and try again',
      );
    }

    await this.audit.append(tx, {
      id: this.ids.next(),
      companyId: input.companyId,
      actorId: input.actorId,
      action: 'sales.invoice.reversed',
      entityType: 'sales_invoice',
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

    const reloaded = await this.invoices.findById(tx, input.companyId, props.id);
    if (!reloaded) {
      throw new Error('The sales invoice disappeared inside its own transaction');
    }
    return ok(toSalesInvoiceView(reloaded));
  }
}

export interface ReverseSalesInvoiceInput {
  readonly companyId: string;
  readonly id: string;
  readonly actorId: string;
  readonly ip: string | null;
  readonly reason?: string | undefined;
  /** Business date for the reversal document; defaults to today. */
  readonly date?: string | undefined;
}

/** Opens the reversing document for a posted sales invoice. */
export class ReverseSalesInvoiceUseCase {
  constructor(
    private readonly uow: UnitOfWork,
    private readonly invoices: SalesInvoiceRepository,
    private readonly deliveries: DeliveryRepository,
    private readonly openItems: OpenItemRepository,
    private readonly companies: CompanyRepository,
    private readonly sequences: DocumentSequenceRepository,
    private readonly audit: AuditLogRepository,
    private readonly clock: Clock,
    private readonly ids: IdGenerator,
  ) {}

  async execute(input: ReverseSalesInvoiceInput): Promise<Result<SalesInvoiceView>> {
    const now = this.clock.now();
    return this.uow.transaction(async (tx) => {
      const row = await this.invoices.findById(tx, input.companyId, input.id);
      if (!row) {
        return failWith<SalesInvoiceView>('SALES.INVOICE_NOT_FOUND', 'Sales invoice not found', {
          id: input.id,
        });
      }
      if (row.invoice.snapshot.status !== 'posted') {
        return failWith<SalesInvoiceView>(
          'SALES.INVOICE_NOT_POSTED',
          'Only a posted invoice can be reversed',
          {
            status: row.invoice.snapshot.status,
          },
        );
      }
      const openItem = await this.openItems.findBySource(
        tx,
        input.companyId,
        'sales_invoice',
        row.invoice.snapshot.id,
      );
      if (openItem && openItem.snapshot.status !== 'open') {
        return failWith<SalesInvoiceView>(
          'SALES.INVOICE_SETTLED',
          'This invoice has been settled; undo the settlement first',
          { docNo: row.invoice.snapshot.docNo, status: openItem.snapshot.status },
        );
      }
      const delivery = await this.deliveries.findById(
        tx,
        input.companyId,
        row.invoice.snapshot.deliveryId,
      );
      if (!delivery) {
        return failWith<SalesInvoiceView>('SALES.DELIVERY_NOT_FOUND', 'Delivery not found', {
          id: row.invoice.snapshot.deliveryId,
        });
      }
      if (delivery.delivery.snapshot.lines.some((line) => !line.returnedQuantity.isZero())) {
        return failWith<SalesInvoiceView>(
          'SALES.INVOICE_RETURNED',
          'Returns have been posted against this delivery; the invoice cannot be reversed',
          { docNo: row.invoice.snapshot.docNo },
        );
      }
      const company = await this.companies.findById(tx, input.companyId);
      if (!company) {
        return failWith<SalesInvoiceView>('ORG.COMPANY_NOT_FOUND', 'Company not found');
      }
      const reversalDate = input.date ?? businessDate(now, company.timezone);

      const docNo = await this.sequences.allocate(tx, {
        companyId: input.companyId,
        docType: 'sales_invoice',
        periodKey: periodKeyOf(reversalDate),
        prefix: 'SI',
        padding: 4,
      });

      const created = SalesInvoiceModel.createReversal(row.invoice, {
        id: this.ids.next(),
        docNo: docNo.docNo,
        invoiceDate: reversalDate,
        note: input.reason?.trim() || `Reversal of ${row.invoice.snapshot.docNo}`,
        lineIds: row.invoice.snapshot.lines.map(() => this.ids.next()),
        actorId: input.actorId,
        now,
      });
      if (!created.ok) {
        return fail(created.error);
      }
      await this.invoices.insert(tx, created.value);
      await this.audit.append(tx, {
        id: this.ids.next(),
        companyId: input.companyId,
        actorId: input.actorId,
        action: 'sales.invoice.reversal_created',
        entityType: 'sales_invoice',
        entityId: created.value.snapshot.id,
        before: null,
        after: {
          docNo: created.value.snapshot.docNo,
          reversalOfId: row.invoice.snapshot.id,
          reversalOfDocNo: row.invoice.snapshot.docNo,
        },
        ip: input.ip,
        createdAt: now,
      });

      const reloaded = await this.invoices.findById(tx, input.companyId, created.value.snapshot.id);
      if (!reloaded) {
        throw new Error('The reversal disappeared inside its own transaction');
      }
      return ok(toSalesInvoiceView(reloaded));
    });
  }
}

export class ListSalesInvoicesUseCase {
  constructor(
    private readonly uow: UnitOfWork,
    private readonly invoices: SalesInvoiceRepository,
  ) {}

  async execute(companyId: string, query: ListSalesInvoicesQuery): Promise<SalesInvoiceView[]> {
    const rows = await this.uow.transaction((tx) =>
      this.invoices.list(tx, companyId, {
        status: query.status,
        deliveryId: query.deliveryId,
        customerPartyId: query.customerPartyId,
        limit: query.limit,
      }),
    );
    return rows.map(toSalesInvoiceView);
  }
}

export class GetSalesInvoiceUseCase {
  constructor(
    private readonly uow: UnitOfWork,
    private readonly invoices: SalesInvoiceRepository,
  ) {}

  async execute(companyId: string, id: string): Promise<Result<SalesInvoiceView>> {
    return this.uow.transaction(async (tx) => {
      const row = await this.invoices.findById(tx, companyId, id);
      if (!row) {
        return failWith<SalesInvoiceView>('SALES.INVOICE_NOT_FOUND', 'Sales invoice not found', {
          id,
        });
      }
      return ok(toSalesInvoiceView(row));
    });
  }
}

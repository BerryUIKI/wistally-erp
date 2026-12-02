import type {
  CreatePurchaseInvoiceRequest,
  ListPurchaseInvoicesQuery,
  PurchaseInvoiceView,
} from '@wistally/contracts';
import type {
  AuditLogRepository,
  CompanyRepository,
  DocumentSequenceRepository,
  GoodsReceiptRepository,
  OpenItemRepository,
  PartyRepository,
  PurchaseInvoice,
  PurchaseInvoiceListRow,
  PurchaseInvoiceRepository,
} from '@wistally/domain';
import {
  type CreatePurchaseInvoiceLineInput,
  OpenItem as OpenItemModel,
  PurchaseInvoice as PurchaseInvoiceModel,
  parseTaxRate,
} from '@wistally/domain';
import type { Clock, IdGenerator, Result, Tx, UnitOfWork } from '@wistally/kernel';
import { Money, Quantity, addDays, businessDate, fail, failWith, ok } from '@wistally/kernel';

import { periodKeyOf } from '../accounting/journals.js';
import type { PostingService } from '../accounting/posting.js';
import type { JournalReverser } from '../accounting/reversal-service.js';
import type { PurchaseOrderCommand } from './orders.js';

export interface CreatePurchaseInvoiceInput
  extends CreatePurchaseInvoiceRequest,
    PurchaseOrderCommand {}

export function toPurchaseInvoiceView(row: PurchaseInvoiceListRow): PurchaseInvoiceView {
  const props = row.invoice.snapshot;
  return {
    id: props.id,
    docNo: props.docNo,
    goodsReceiptId: props.goodsReceiptId,
    receiptDocNo: row.receiptDocNo,
    purchaseOrderId: props.purchaseOrderId,
    supplierPartyId: props.supplierPartyId,
    supplierCode: row.supplierCode,
    supplierName: row.supplierName,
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
      goodsReceiptLineId: line.goodsReceiptLineId,
      purchaseOrderLineId: line.purchaseOrderLineId,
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
      accruedNetAmount: line.accruedNetAmount.toStorageString(),
      accruedTaxAmount: line.accruedTaxAmount.toStorageString(),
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

function auditSnapshot(invoice: PurchaseInvoice): Record<string, unknown> {
  const props = invoice.snapshot;
  return {
    docNo: props.docNo,
    goodsReceiptId: props.goodsReceiptId,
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
      accruedNetAmount: line.accruedNetAmount.toStorageString(),
    })),
  };
}

export class CreatePurchaseInvoiceUseCase {
  constructor(
    private readonly uow: UnitOfWork,
    private readonly invoices: PurchaseInvoiceRepository,
    private readonly receipts: GoodsReceiptRepository,
    private readonly parties: PartyRepository,
    private readonly sequences: DocumentSequenceRepository,
    private readonly audit: AuditLogRepository,
    private readonly clock: Clock,
    private readonly ids: IdGenerator,
  ) {}

  async execute(input: CreatePurchaseInvoiceInput): Promise<Result<PurchaseInvoiceView>> {
    const now = this.clock.now();
    return this.uow.transaction(async (tx) => {
      const receiptRow = await this.receipts.findById(tx, input.companyId, input.goodsReceiptId);
      if (!receiptRow) {
        return failWith<PurchaseInvoiceView>(
          'PURCHASING.RECEIPT_NOT_FOUND',
          'Goods receipt not found',
          {
            id: input.goodsReceiptId,
          },
        );
      }
      const receipt = receiptRow.receipt;
      if (receipt.snapshot.status !== 'posted') {
        return failWith<PurchaseInvoiceView>(
          'PURCHASING.RECEIPT_NOT_POSTED',
          'Only a posted receipt can be invoiced',
          { status: receipt.snapshot.status },
        );
      }

      const supplier = await this.parties.findById(
        tx,
        input.companyId,
        receipt.snapshot.supplierPartyId,
      );
      if (!supplier) {
        return failWith<PurchaseInvoiceView>('PARTY.PARTY_NOT_FOUND', 'Supplier not found');
      }

      const lines: CreatePurchaseInvoiceLineInput[] = [];
      for (const line of input.lines) {
        let quantity: Quantity;
        let unitPrice: Money;
        try {
          quantity = Quantity.fromString(line.quantity);
          unitPrice = Money.fromString(line.unitPrice, receipt.snapshot.currency);
        } catch {
          return failWith<PurchaseInvoiceView>(
            'PURCHASING.INVALID_LINE',
            'Use numeric quantities and prices',
            { goodsReceiptLineId: line.goodsReceiptLineId },
          );
        }
        const taxRate = parseTaxRate(line.taxRate);
        if (!taxRate.ok) {
          return fail(taxRate.error);
        }
        lines.push({
          id: this.ids.next(),
          goodsReceiptLineId: line.goodsReceiptLineId,
          quantity,
          unitPrice,
          taxRate: taxRate.value,
        });
      }

      const dueDate =
        input.dueDate ?? addDays(input.invoiceDate, supplier.snapshot.paymentTermsDays);

      const docNo = await this.sequences.allocate(tx, {
        companyId: input.companyId,
        docType: 'purchase_invoice',
        periodKey: periodKeyOf(input.invoiceDate),
        prefix: 'PI',
        padding: 4,
      });

      const created = PurchaseInvoiceModel.create({
        id: this.ids.next(),
        companyId: input.companyId,
        docNo: docNo.docNo,
        receipt,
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
        action: 'purchasing.invoice.created',
        entityType: 'purchase_invoice',
        entityId: created.value.snapshot.id,
        before: null,
        after: auditSnapshot(created.value),
        ip: input.ip,
        createdAt: now,
      });

      const reloaded = await this.invoices.findById(tx, input.companyId, created.value.snapshot.id);
      if (!reloaded) {
        throw new Error('The purchase invoice disappeared inside its own transaction');
      }
      return ok(toPurchaseInvoiceView(reloaded));
    });
  }
}

abstract class PurchaseInvoiceActionUseCase {
  constructor(
    protected readonly uow: UnitOfWork,
    protected readonly invoices: PurchaseInvoiceRepository,
    protected readonly audit: AuditLogRepository,
    protected readonly clock: Clock,
    protected readonly ids: IdGenerator,
  ) {}

  protected abstract readonly action: string;
  protected abstract transition(
    invoice: PurchaseInvoice,
    input: { actorId: string; now: Date },
  ): Result<PurchaseInvoice>;

  async execute(
    companyId: string,
    id: string,
    actorId: string,
    ip: string | null,
  ): Promise<Result<PurchaseInvoiceView>> {
    const now = this.clock.now();
    return this.uow.transaction(async (tx) => {
      const row = await this.invoices.findById(tx, companyId, id);
      if (!row) {
        return failWith<PurchaseInvoiceView>(
          'PURCHASING.INVOICE_NOT_FOUND',
          'Purchase invoice not found',
          {
            id,
          },
        );
      }
      const moved = this.transition(row.invoice, { actorId, now });
      if (!moved.ok) {
        return fail(moved.error);
      }
      const saved = await this.invoices.update(tx, moved.value);
      if (!saved) {
        return failWith<PurchaseInvoiceView>(
          'PURCHASING.VERSION_CONFLICT',
          'This invoice was changed by somebody else; reload and try again',
        );
      }
      await this.audit.append(tx, {
        id: this.ids.next(),
        companyId,
        actorId,
        action: this.action,
        entityType: 'purchase_invoice',
        entityId: id,
        before: { status: row.invoice.snapshot.status },
        after: { status: moved.value.snapshot.status },
        ip,
        createdAt: now,
      });

      const reloaded = await this.invoices.findById(tx, companyId, id);
      if (!reloaded) {
        throw new Error('The purchase invoice disappeared inside its own transaction');
      }
      return ok(toPurchaseInvoiceView(reloaded));
    });
  }
}

export class SubmitPurchaseInvoiceUseCase extends PurchaseInvoiceActionUseCase {
  protected readonly action = 'purchasing.invoice.submitted';
  protected transition(invoice: PurchaseInvoice, input: { actorId: string; now: Date }) {
    return invoice.submit(input);
  }
}

export class ApprovePurchaseInvoiceUseCase extends PurchaseInvoiceActionUseCase {
  protected readonly action = 'purchasing.invoice.approved';
  protected transition(invoice: PurchaseInvoice, input: { actorId: string; now: Date }) {
    return invoice.approve(input);
  }
}

export class CancelPurchaseInvoiceUseCase extends PurchaseInvoiceActionUseCase {
  protected readonly action = 'purchasing.invoice.cancelled';
  protected transition(invoice: PurchaseInvoice, input: { actorId: string; now: Date }) {
    return invoice.cancel(input);
  }
}

export interface PostPurchaseInvoiceInput {
  readonly companyId: string;
  readonly id: string;
  readonly actorId: string;
  readonly ip: string | null;
}

/**
 * Posts an invoice: reverse the receipt's accrual, book the payables open item,
 * and mark the receipt's lines as invoiced — in one transaction.
 *
 * The receipt row is locked before anything is written and the over-invoice
 * check runs again under that lock, so two invoices against one receipt cannot
 * both claim the same quantity.
 */
export class PostPurchaseInvoiceUseCase {
  constructor(
    private readonly uow: UnitOfWork,
    private readonly invoices: PurchaseInvoiceRepository,
    private readonly receipts: GoodsReceiptRepository,
    private readonly openItems: OpenItemRepository,
    private readonly posting: PostingService,
    private readonly reverser: JournalReverser,
    private readonly companies: CompanyRepository,
    private readonly audit: AuditLogRepository,
    private readonly clock: Clock,
    private readonly ids: IdGenerator,
  ) {}

  async execute(input: PostPurchaseInvoiceInput): Promise<Result<PurchaseInvoiceView>> {
    const now = this.clock.now();
    return this.uow.transaction(async (tx) => {
      const row = await this.invoices.findById(tx, input.companyId, input.id);
      if (!row) {
        return failWith<PurchaseInvoiceView>(
          'PURCHASING.INVOICE_NOT_FOUND',
          'Purchase invoice not found',
          {
            id: input.id,
          },
        );
      }
      const invoice = row.invoice;
      const props = invoice.snapshot;
      if (props.status !== 'approved') {
        return failWith<PurchaseInvoiceView>(
          'PURCHASING.INVALID_STATE',
          'Only an approved invoice can be posted',
          { status: props.status },
        );
      }

      if (props.reversalOfId !== null) {
        return this.postReversal(tx, invoice, input);
      }

      const receipt = await this.receipts.lockById(tx, input.companyId, props.goodsReceiptId);
      if (!receipt) {
        return failWith<PurchaseInvoiceView>(
          'PURCHASING.RECEIPT_NOT_FOUND',
          'Goods receipt not found',
          { id: props.goodsReceiptId },
        );
      }
      const invoiced = receipt.recordInvoice(
        props.lines.map((line) => ({
          lineId: line.goodsReceiptLineId,
          quantity: line.quantity,
        })),
        { actorId: input.actorId, now },
      );
      if (!invoiced.ok) {
        return fail(invoiced.error);
      }

      const accrued = invoice.accruedTotals();
      const entry = await this.posting.post(tx, {
        companyId: input.companyId,
        entryDate: props.invoiceDate,
        memo: `Purchase invoice ${props.docNo}`,
        sourceType: 'purchase_invoice',
        sourceId: props.id,
        sourceEvent: 'posted',
        event: {
          type: 'purchaseInvoice',
          net: props.netAmount,
          tax: props.taxAmount,
          accruedNet: accrued.net,
          accruedTax: accrued.tax,
          partyId: props.supplierPartyId,
        },
        actorId: input.actorId,
        ip: input.ip,
      });
      if (!entry.ok) {
        return fail(entry.error);
      }

      const savedReceipt = await this.receipts.updateInvoiced(tx, invoiced.value);
      if (!savedReceipt) {
        return failWith<PurchaseInvoiceView>(
          'PURCHASING.VERSION_CONFLICT',
          'This receipt was changed by somebody else; reload and try again',
        );
      }

      const openItem = OpenItemModel.create({
        id: this.ids.next(),
        companyId: input.companyId,
        partyId: props.supplierPartyId,
        type: 'payable',
        sourceType: 'purchase_invoice',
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
        return failWith<PurchaseInvoiceView>(
          'PURCHASING.VERSION_CONFLICT',
          'This invoice was changed by somebody else; reload and try again',
        );
      }

      await this.audit.append(tx, {
        id: this.ids.next(),
        companyId: input.companyId,
        actorId: input.actorId,
        action: 'purchasing.invoice.posted',
        entityType: 'purchase_invoice',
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
        throw new Error('The purchase invoice disappeared inside its own transaction');
      }
      return ok(toPurchaseInvoiceView(reloaded));
    });
  }

  /**
   * Posts the document that reverses an invoice.
   *
   * The journal entry is reversed, the payables open item the invoice opened is
   * removed, and the invoiced quantities go back to the receipt so the goods can
   * be invoiced again. An invoice something has been settled against cannot be
   * reversed until that settlement is undone.
   */
  private async postReversal(
    tx: Tx,
    reversal: PurchaseInvoice,
    input: PostPurchaseInvoiceInput,
  ): Promise<Result<PurchaseInvoiceView>> {
    const now = this.clock.now();
    const props = reversal.snapshot;
    const originalId = props.reversalOfId as string;

    const originalRow = await this.invoices.findById(tx, input.companyId, originalId);
    if (!originalRow) {
      return failWith<PurchaseInvoiceView>(
        'PURCHASING.INVOICE_NOT_FOUND',
        'The invoice this document reverses no longer exists',
        { id: originalId },
      );
    }
    const original = originalRow.invoice;
    if (original.snapshot.status !== 'posted') {
      return failWith<PurchaseInvoiceView>(
        'PURCHASING.INVALID_STATE',
        'Only a posted invoice can be reversed',
        { status: original.snapshot.status },
      );
    }

    const openItem = await this.openItems.findBySource(
      tx,
      input.companyId,
      'purchase_invoice',
      original.snapshot.id,
    );
    if (openItem && openItem.snapshot.status !== 'open') {
      return failWith<PurchaseInvoiceView>(
        'PURCHASING.INVOICE_SETTLED',
        'This invoice has been settled; undo the settlement first',
        { docNo: original.snapshot.docNo, status: openItem.snapshot.status },
      );
    }

    const receipt = await this.receipts.lockById(
      tx,
      input.companyId,
      original.snapshot.goodsReceiptId,
    );
    if (!receipt) {
      return failWith<PurchaseInvoiceView>(
        'PURCHASING.RECEIPT_NOT_FOUND',
        'Goods receipt not found',
        { id: original.snapshot.goodsReceiptId },
      );
    }
    const released = receipt.releaseInvoice(
      original.snapshot.lines.map((line) => ({
        lineId: line.goodsReceiptLineId,
        quantity: line.quantity,
      })),
      { actorId: input.actorId, now },
    );
    if (!released.ok) {
      return fail(released.error);
    }
    const savedReceipt = await this.receipts.updateInvoiced(tx, released.value);
    if (!savedReceipt) {
      return failWith<PurchaseInvoiceView>(
        'PURCHASING.VERSION_CONFLICT',
        'This receipt was changed by somebody else; reload and try again',
      );
    }

    if (openItem) {
      await this.openItems.deleteBySource(
        tx,
        input.companyId,
        'purchase_invoice',
        original.snapshot.id,
      );
    }

    const company = await this.companies.findById(tx, input.companyId);
    if (!company) {
      return failWith<PurchaseInvoiceView>('ORG.COMPANY_NOT_FOUND', 'Company not found');
    }
    const entry = await this.reverser.reverseBySource(tx, {
      companyId: input.companyId,
      sourceType: 'purchase_invoice',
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
      return failWith<PurchaseInvoiceView>(
        'PURCHASING.VERSION_CONFLICT',
        'This invoice was changed by somebody else; reload and try again',
      );
    }

    const moved = reversal.post({ actorId: input.actorId, now });
    if (!moved.ok) {
      return fail(moved.error);
    }
    const saved = await this.invoices.update(tx, moved.value);
    if (!saved) {
      return failWith<PurchaseInvoiceView>(
        'PURCHASING.VERSION_CONFLICT',
        'This invoice was changed by somebody else; reload and try again',
      );
    }

    await this.audit.append(tx, {
      id: this.ids.next(),
      companyId: input.companyId,
      actorId: input.actorId,
      action: 'purchasing.invoice.reversed',
      entityType: 'purchase_invoice',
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
      throw new Error('The purchase invoice disappeared inside its own transaction');
    }
    return ok(toPurchaseInvoiceView(reloaded));
  }
}

export interface ReversePurchaseInvoiceInput {
  readonly companyId: string;
  readonly id: string;
  readonly actorId: string;
  readonly ip: string | null;
  readonly reason?: string | undefined;
  /** Business date for the reversal document; defaults to today. */
  readonly date?: string | undefined;
}

/** Opens the reversing document for a posted invoice. */
export class ReversePurchaseInvoiceUseCase {
  constructor(
    private readonly uow: UnitOfWork,
    private readonly invoices: PurchaseInvoiceRepository,
    private readonly openItems: OpenItemRepository,
    private readonly companies: CompanyRepository,
    private readonly sequences: DocumentSequenceRepository,
    private readonly audit: AuditLogRepository,
    private readonly clock: Clock,
    private readonly ids: IdGenerator,
  ) {}

  async execute(input: ReversePurchaseInvoiceInput): Promise<Result<PurchaseInvoiceView>> {
    const now = this.clock.now();
    return this.uow.transaction(async (tx) => {
      const row = await this.invoices.findById(tx, input.companyId, input.id);
      if (!row) {
        return failWith<PurchaseInvoiceView>(
          'PURCHASING.INVOICE_NOT_FOUND',
          'Purchase invoice not found',
          { id: input.id },
        );
      }
      if (row.invoice.snapshot.status !== 'posted') {
        return failWith<PurchaseInvoiceView>(
          'PURCHASING.INVOICE_NOT_POSTED',
          'Only a posted invoice can be reversed',
          { status: row.invoice.snapshot.status },
        );
      }
      const openItem = await this.openItems.findBySource(
        tx,
        input.companyId,
        'purchase_invoice',
        row.invoice.snapshot.id,
      );
      if (openItem && openItem.snapshot.status !== 'open') {
        return failWith<PurchaseInvoiceView>(
          'PURCHASING.INVOICE_SETTLED',
          'This invoice has been settled; undo the settlement first',
          { docNo: row.invoice.snapshot.docNo, status: openItem.snapshot.status },
        );
      }
      const company = await this.companies.findById(tx, input.companyId);
      if (!company) {
        return failWith<PurchaseInvoiceView>('ORG.COMPANY_NOT_FOUND', 'Company not found');
      }
      const reversalDate = input.date ?? businessDate(now, company.timezone);

      const docNo = await this.sequences.allocate(tx, {
        companyId: input.companyId,
        docType: 'purchase_invoice',
        periodKey: periodKeyOf(reversalDate),
        prefix: 'PI',
        padding: 4,
      });

      const created = PurchaseInvoiceModel.createReversal(row.invoice, {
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
        action: 'purchasing.invoice.reversal_created',
        entityType: 'purchase_invoice',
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
      return ok(toPurchaseInvoiceView(reloaded));
    });
  }
}

export class ListPurchaseInvoicesUseCase {
  constructor(
    private readonly uow: UnitOfWork,
    private readonly invoices: PurchaseInvoiceRepository,
  ) {}

  async execute(
    companyId: string,
    query: ListPurchaseInvoicesQuery,
  ): Promise<PurchaseInvoiceView[]> {
    const rows = await this.uow.transaction((tx) =>
      this.invoices.list(tx, companyId, {
        status: query.status,
        goodsReceiptId: query.goodsReceiptId,
        supplierPartyId: query.supplierPartyId,
        limit: query.limit,
      }),
    );
    return rows.map(toPurchaseInvoiceView);
  }
}

export class GetPurchaseInvoiceUseCase {
  constructor(
    private readonly uow: UnitOfWork,
    private readonly invoices: PurchaseInvoiceRepository,
  ) {}

  async execute(companyId: string, id: string): Promise<Result<PurchaseInvoiceView>> {
    return this.uow.transaction(async (tx) => {
      const row = await this.invoices.findById(tx, companyId, id);
      if (!row) {
        return failWith<PurchaseInvoiceView>(
          'PURCHASING.INVOICE_NOT_FOUND',
          'Purchase invoice not found',
          {
            id,
          },
        );
      }
      return ok(toPurchaseInvoiceView(row));
    });
  }
}

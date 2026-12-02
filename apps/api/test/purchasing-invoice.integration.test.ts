import type { RowDataPacket } from 'mysql2/promise';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import {
  ApproveGoodsReceiptUseCase,
  ApprovePurchaseInvoiceUseCase,
  ApprovePurchaseOrderUseCase,
  CreateGoodsReceiptUseCase,
  CreatePurchaseInvoiceUseCase,
  CreatePurchaseOrderUseCase,
  JournalReverser,
  ListOpenItemsUseCase,
  MappingAccountResolver,
  PostGoodsReceiptUseCase,
  PostPurchaseInvoiceUseCase,
  PostingService,
  SubmitGoodsReceiptUseCase,
  SubmitPurchaseInvoiceUseCase,
  SubmitPurchaseOrderUseCase,
} from '@wistally/application';
import type { GoodsReceiptView, PurchaseInvoiceView } from '@wistally/contracts';
import {
  type DatabaseHandle,
  DrizzleAccountMappingRepository,
  DrizzleAccountRepository,
  DrizzleAuditLogRepository,
  DrizzleCatalogRepository,
  DrizzleCompanyRepository,
  DrizzleDocumentSequenceRepository,
  DrizzleGoodsReceiptRepository,
  DrizzleInventoryRepository,
  DrizzleItemRepository,
  DrizzleJournalEntryRepository,
  DrizzleLedgerRepository,
  DrizzleOpenItemRepository,
  DrizzlePartyRepository,
  DrizzlePeriodRepository,
  DrizzlePurchaseInvoiceRepository,
  DrizzlePurchaseOrderRepository,
  DrizzleUnitOfWork,
  DrizzleWarehouseRepository,
  createDatabase,
} from '@wistally/db';
import { Item, Party, Uom } from '@wistally/domain';
import { FixedClock, UuidV7Generator, uuidv7 } from '@wistally/kernel';

const DATABASE_URL = process.env.DATABASE_URL;
const describeIfDatabase = DATABASE_URL ? describe : describe.skip;

const ENTRY_DATE = '2026-12-11';
const RECEIPT_DATE = '2026-12-10';

describeIfDatabase('purchasing: invoices and payables', () => {
  let handle: DatabaseHandle;
  let unitOfWork: DrizzleUnitOfWork;
  let createInvoice: CreatePurchaseInvoiceUseCase;
  let submitInvoice: SubmitPurchaseInvoiceUseCase;
  let approveInvoice: ApprovePurchaseInvoiceUseCase;
  let postInvoice: PostPurchaseInvoiceUseCase;
  let listOpenItems: ListOpenItemsUseCase;
  let companyId: string;
  let warehouseId: string;
  let supplierId: string;
  let itemId: string;
  let uomId: string;
  let actorId: string;
  let receiptId = '';

  const short = Date.now().toString(36).slice(-5).toUpperCase();

  beforeAll(async () => {
    handle = createDatabase(DATABASE_URL as string, 4);
    unitOfWork = new DrizzleUnitOfWork(handle.db);

    const orders = new DrizzlePurchaseOrderRepository();
    const receipts = new DrizzleGoodsReceiptRepository();
    const invoices = new DrizzlePurchaseInvoiceRepository();
    const openItems = new DrizzleOpenItemRepository();
    const parties = new DrizzlePartyRepository();
    const warehouses = new DrizzleWarehouseRepository();
    const items = new DrizzleItemRepository();
    const catalog = new DrizzleCatalogRepository();
    const companies = new DrizzleCompanyRepository();
    const sequences = new DrizzleDocumentSequenceRepository();
    const audit = new DrizzleAuditLogRepository();
    const inventory = new DrizzleInventoryRepository();
    const journals = new DrizzleJournalEntryRepository();
    const ledger = new DrizzleLedgerRepository();
    const accounts = new DrizzleAccountRepository();
    const mappings = new DrizzleAccountMappingRepository();
    const periods = new DrizzlePeriodRepository();
    const clock = new FixedClock(new Date(`${ENTRY_DATE}T02:00:00.000Z`));
    const ids = new UuidV7Generator();
    actorId = uuidv7();

    const posting = new PostingService(
      journals,
      ledger,
      sequences,
      new MappingAccountResolver(mappings),
      accounts,
      periods,
      audit,
      clock,
      ids,
    );

    const createOrder = new CreatePurchaseOrderUseCase(
      unitOfWork,
      orders,
      parties,
      warehouses,
      items,
      companies,
      sequences,
      audit,
      clock,
      ids,
    );
    const submitOrder = new SubmitPurchaseOrderUseCase(unitOfWork, orders, audit, clock, ids);
    const approveOrder = new ApprovePurchaseOrderUseCase(unitOfWork, orders, audit, clock, ids);
    const createReceipt = new CreateGoodsReceiptUseCase(
      unitOfWork,
      receipts,
      orders,
      sequences,
      audit,
      clock,
      ids,
    );
    const submitReceipt = new SubmitGoodsReceiptUseCase(unitOfWork, receipts, audit, clock, ids);
    const approveReceipt = new ApproveGoodsReceiptUseCase(unitOfWork, receipts, audit, clock, ids);
    const reverser = new JournalReverser(journals, periods, sequences, ledger, audit, ids);
    const postReceipt = new PostGoodsReceiptUseCase(
      unitOfWork,
      receipts,
      orders,
      inventory,
      posting,
      reverser,
      companies,
      audit,
      clock,
      ids,
    );
    createInvoice = new CreatePurchaseInvoiceUseCase(
      unitOfWork,
      invoices,
      receipts,
      parties,
      sequences,
      audit,
      clock,
      ids,
    );
    submitInvoice = new SubmitPurchaseInvoiceUseCase(unitOfWork, invoices, audit, clock, ids);
    approveInvoice = new ApprovePurchaseInvoiceUseCase(unitOfWork, invoices, audit, clock, ids);
    postInvoice = new PostPurchaseInvoiceUseCase(
      unitOfWork,
      invoices,
      receipts,
      openItems,
      posting,
      reverser,
      companies,
      audit,
      clock,
      ids,
    );
    listOpenItems = new ListOpenItemsUseCase(unitOfWork, openItems);

    const [companyRows] = await handle.pool.query<RowDataPacket[]>(
      'select id from companies order by created_at asc limit 1',
    );
    companyId = (companyRows[0]?.id as string | undefined) ?? '';

    const [warehouseRows] = await handle.pool.query<RowDataPacket[]>(
      'select id from warehouses where company_id = ? order by code limit 1',
      [companyId],
    );
    warehouseId = (warehouseRows[0]?.id as string | undefined) ?? '';

    const now = clock.now();
    const uom = Uom.create({
      id: uuidv7(),
      companyId,
      code: `V${short}`,
      name: `Unit ${short}`,
      actorId,
      now,
    });
    if (!uom.ok) throw new Error('expected the unit to be valid');
    uomId = uom.value.snapshot.id;
    await unitOfWork.transaction((tx) => catalog.insertUom(tx, uom.value));

    const item = Item.create({
      id: uuidv7(),
      companyId,
      sku: `IN${short}`,
      name: 'Invoiced widget',
      categoryId: null,
      baseUomId: uomId,
      itemType: 'goods',
      barcodes: [],
      actorId,
      now,
    });
    if (!item.ok) throw new Error('expected the item to be valid');
    itemId = item.value.snapshot.id;
    await unitOfWork.transaction((tx) => items.insert(tx, item.value));

    const supplier = Party.create({
      id: uuidv7(),
      companyId,
      code: `IV${short}`,
      name: 'Invoice supplier',
      kind: 'company',
      taxNo: null,
      roles: ['supplier'],
      creditLimit: null,
      creditLimitCurrency: 'CNY',
      paymentTermsDays: 30,
      notes: null,
      contacts: [],
      addresses: [],
      actorId,
      now,
    });
    if (!supplier.ok) throw new Error('expected the supplier to be valid');
    supplierId = supplier.value.snapshot.id;
    await unitOfWork.transaction((tx) => parties.insert(tx, supplier.value));

    // Order 6 at 12.50, receive all of it, so the invoice below has room.
    const order = await createOrder.execute({
      companyId,
      actorId,
      ip: null,
      supplierPartyId: supplierId,
      warehouseId,
      orderDate: RECEIPT_DATE,
      lines: [{ itemId, quantity: '6', unitPrice: '12.5', taxRate: '0.13' }],
    });
    if (!order.ok) throw new Error(order.error.code);
    await submitOrder.execute(companyId, order.value.id, actorId, null);
    const approvedOrder = await approveOrder.execute(companyId, order.value.id, actorId, null);
    if (!approvedOrder.ok) throw new Error(approvedOrder.error.code);

    const receipt = await createReceipt.execute({
      companyId,
      actorId,
      ip: null,
      purchaseOrderId: order.value.id,
      receiptDate: RECEIPT_DATE,
      lines: [{ purchaseOrderLineId: approvedOrder.value.lines[0]?.id ?? '', quantity: '6' }],
    });
    if (!receipt.ok) throw new Error(receipt.error.code);
    await submitReceipt.execute(companyId, receipt.value.id, actorId, null);
    await approveReceipt.execute(companyId, receipt.value.id, actorId, null);
    const posted = await postReceipt.execute({
      companyId,
      id: receipt.value.id,
      actorId,
      ip: null,
    });
    if (!posted.ok) throw new Error(posted.error.code);
    receiptId = receipt.value.id;
  });

  afterAll(async () => {
    if (actorId) {
      await handle.pool.query(
        "delete from ledger_entries where journal_entry_id in (select id from journal_entries where company_id = ? and source_type in ('goods_receipt','purchase_invoice'))",
        [companyId],
      );
      await handle.pool.query(
        "delete from journal_entries where company_id = ? and source_type in ('goods_receipt','purchase_invoice')",
        [companyId],
      );
      await handle.pool.query('delete from open_items where party_id = ?', [supplierId]);
      await handle.pool.query(
        'delete from purchase_invoice_lines where purchase_invoice_id in (select id from purchase_invoices where supplier_party_id = ?)',
        [supplierId],
      );
      await handle.pool.query('delete from purchase_invoices where supplier_party_id = ?', [
        supplierId,
      ]);
      await handle.pool.query('delete from goods_receipts where supplier_party_id = ?', [
        supplierId,
      ]);
      await handle.pool.query('delete from purchase_orders where supplier_party_id = ?', [
        supplierId,
      ]);
      await handle.pool.query('delete from stock_transactions where item_id = ?', [itemId]);
      await handle.pool.query('delete from inventory_balances where item_id = ?', [itemId]);
      await handle.pool.query('delete from audit_logs where actor_id = ?', [actorId]);
      await handle.pool.query('delete from items where id = ?', [itemId]);
      await handle.pool.query('delete from uoms where id = ?', [uomId]);
      await handle.pool.query('delete from parties where id = ?', [supplierId]);
    }
    await handle.pool.end();
  });

  async function invoiceDraft(quantity: string, unitPrice: string): Promise<PurchaseInvoiceView> {
    const created = await createInvoice.execute({
      companyId,
      actorId,
      ip: null,
      goodsReceiptId: receiptId,
      invoiceDate: ENTRY_DATE,
      lines: [
        { goodsReceiptLineId: await firstReceiptLineId(), quantity, unitPrice, taxRate: '0.13' },
      ],
    });
    if (!created.ok) throw new Error(`expected the invoice: ${created.error.code}`);
    return created.value;
  }

  async function firstReceiptLineId(): Promise<string> {
    const [rows] = await handle.pool.query<RowDataPacket[]>(
      'select id from goods_receipt_lines where goods_receipt_id = ? order by line_no limit 1',
      [receiptId],
    );
    return (rows[0]?.id as string | undefined) ?? '';
  }

  it('invoices part of a receipt at a higher price and posts the variance', async () => {
    const draft = await invoiceDraft('4', '13');
    expect(draft.docNo).toMatch(/^PI-/);
    expect(draft.netAmount).toBe('52.000000');
    expect(draft.taxAmount).toBe('6.760000');
    expect(draft.grossAmount).toBe('58.760000');
    // 30-day terms from the supplier.
    expect(draft.dueDate).toBe('2027-01-10');

    const submitted = await submitInvoice.execute(companyId, draft.id, actorId, null);
    if (!submitted.ok) throw new Error(submitted.error.code);
    const approved = await approveInvoice.execute(companyId, draft.id, actorId, null);
    if (!approved.ok) throw new Error(approved.error.code);

    const posted = await postInvoice.execute({
      companyId,
      id: draft.id,
      actorId,
      ip: null,
    });
    if (!posted.ok) throw new Error(`expected the invoice to post: ${posted.error.code}`);
    expect(posted.value.status).toBe('posted');

    const [journalRows] = await handle.pool.query<RowDataPacket[]>(
      "select id from journal_entries where company_id = ? and source_type = 'purchase_invoice' and source_id = ?",
      [companyId, draft.id],
    );
    expect(journalRows).toHaveLength(1);

    const [lines] = await handle.pool.query<RowDataPacket[]>(
      `select a.code, sum(le.debit_amount) as debit, sum(le.credit_amount) as credit
         from ledger_entries le
         join accounts a on a.id = le.account_id
        where le.journal_entry_id = ?
        group by a.code
        order by a.code`,
      [journalRows[0]?.id],
    );
    const byCode = new Map(lines.map((row) => [String(row.code), row]));
    // GRNI is debited with the accrual and AP credited with the invoice.
    expect(String(byCode.get('2202')?.debit)).toBe('56.500000');
    expect(String(byCode.get('2202')?.credit)).toBe('58.760000');
    // Inventory carries the 4 × 0.50 price variance; the VAT line here is only
    // the tax variance, because the receipt already booked the pending input VAT.
    expect(String(byCode.get('1405')?.debit)).toBe('2.000000');
    expect(String(byCode.get('222101')?.debit)).toBe('0.260000');

    const [totals] = await handle.pool.query<RowDataPacket[]>(
      'select sum(debit_amount) as debit, sum(credit_amount) as credit from ledger_entries where journal_entry_id = ?',
      [journalRows[0]?.id],
    );
    expect(String(totals[0]?.debit)).toBe('58.760000');
    expect(String(totals[0]?.credit)).toBe('58.760000');

    const [openItemRows] = await handle.pool.query<RowDataPacket[]>(
      'select total_amount, settled_amount, remaining_amount, due_date, status from open_items where source_id = ?',
      [draft.id],
    );
    expect(openItemRows).toHaveLength(1);
    expect(String(openItemRows[0]?.total_amount)).toBe('58.760000');
    expect(String(openItemRows[0]?.settled_amount)).toBe('0.000000');
    expect(String(openItemRows[0]?.remaining_amount)).toBe('58.760000');
    expect(String(openItemRows[0]?.due_date)).toBe('2027-01-10');
    expect(String(openItemRows[0]?.status)).toBe('open');

    const [receiptLines] = await handle.pool.query<RowDataPacket[]>(
      'select quantity, invoiced_qty from goods_receipt_lines where goods_receipt_id = ?',
      [receiptId],
    );
    expect(String(receiptLines[0]?.quantity)).toBe('6.000000');
    expect(String(receiptLines[0]?.invoiced_qty)).toBe('4.000000');
  });

  it('lists the payable as an open item', async () => {
    const rows = await listOpenItems.execute(companyId, { type: 'payable', limit: 50 });
    const mine = rows.filter((row) => row.partyId === supplierId);
    expect(mine).toHaveLength(1);
    expect(mine[0]?.remainingAmount).toBe('58.760000');
    expect(mine[0]?.sourceType).toBe('purchase_invoice');
    expect(mine[0]?.status).toBe('open');
  });

  it('refuses to invoice more than the receipt has left', async () => {
    const created = await createInvoice.execute({
      companyId,
      actorId,
      ip: null,
      goodsReceiptId: receiptId,
      invoiceDate: ENTRY_DATE,
      lines: [
        {
          goodsReceiptLineId: await firstReceiptLineId(),
          quantity: '3',
          unitPrice: '13',
          taxRate: '0.13',
        },
      ],
    });
    expect(created.ok).toBe(false);
    if (created.ok) return;
    expect(created.error.code).toBe('PURCHASING.OVER_INVOICE');
  });
});

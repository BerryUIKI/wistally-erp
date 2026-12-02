import type { RowDataPacket } from 'mysql2/promise';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import {
  ApproveGoodsReceiptUseCase,
  ApprovePurchaseInvoiceUseCase,
  ApprovePurchaseOrderUseCase,
  ApprovePurchaseReturnUseCase,
  CreateGoodsReceiptUseCase,
  CreatePurchaseInvoiceUseCase,
  CreatePurchaseOrderUseCase,
  CreatePurchaseReturnUseCase,
  JournalReverser,
  MappingAccountResolver,
  PostGoodsReceiptUseCase,
  PostPurchaseInvoiceUseCase,
  PostPurchaseReturnUseCase,
  PostingService,
  SubmitGoodsReceiptUseCase,
  SubmitPurchaseInvoiceUseCase,
  SubmitPurchaseOrderUseCase,
  SubmitPurchaseReturnUseCase,
} from '@wistally/application';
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
  DrizzlePurchaseReturnRepository,
  DrizzleUnitOfWork,
  DrizzleWarehouseRepository,
  createDatabase,
} from '@wistally/db';
import { Item, Party, Uom } from '@wistally/domain';
import { FixedClock, UuidV7Generator, uuidv7 } from '@wistally/kernel';

const DATABASE_URL = process.env.DATABASE_URL;
const describeIfDatabase = DATABASE_URL ? describe : describe.skip;

const RETURN_DATE = '2026-12-14';

describeIfDatabase('purchasing: returns', () => {
  let handle: DatabaseHandle;
  let unitOfWork: DrizzleUnitOfWork;
  let createReturn: CreatePurchaseReturnUseCase;
  let submitReturn: SubmitPurchaseReturnUseCase;
  let approveReturn: ApprovePurchaseReturnUseCase;
  let postReturn: PostPurchaseReturnUseCase;
  let createInvoice: CreatePurchaseInvoiceUseCase;
  let submitInvoice: SubmitPurchaseInvoiceUseCase;
  let approveInvoice: ApprovePurchaseInvoiceUseCase;
  let postInvoice: PostPurchaseInvoiceUseCase;
  let companyId: string;
  let supplierId: string;
  let itemId: string;
  let uomId: string;
  let actorId: string;
  let receiptId = '';
  let receiptLineId = '';

  const short = Date.now().toString(36).slice(-5).toUpperCase();
  const returnIds: string[] = [];
  const invoiceIds: string[] = [];

  beforeAll(async () => {
    handle = createDatabase(DATABASE_URL as string, 4);
    unitOfWork = new DrizzleUnitOfWork(handle.db);

    const orders = new DrizzlePurchaseOrderRepository();
    const receipts = new DrizzleGoodsReceiptRepository();
    const invoices = new DrizzlePurchaseInvoiceRepository();
    const returns = new DrizzlePurchaseReturnRepository();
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
    const clock = new FixedClock(new Date(`${RETURN_DATE}T02:00:00.000Z`));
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
    const reverser = new JournalReverser(journals, periods, sequences, ledger, audit, ids);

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
    createReturn = new CreatePurchaseReturnUseCase(
      unitOfWork,
      returns,
      receipts,
      sequences,
      audit,
      clock,
      ids,
    );
    submitReturn = new SubmitPurchaseReturnUseCase(unitOfWork, returns, audit, clock, ids);
    approveReturn = new ApprovePurchaseReturnUseCase(unitOfWork, returns, audit, clock, ids);
    postReturn = new PostPurchaseReturnUseCase(
      unitOfWork,
      returns,
      receipts,
      inventory,
      posting,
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

    const [companyRows] = await handle.pool.query<RowDataPacket[]>(
      'select id from companies order by created_at asc limit 1',
    );
    companyId = (companyRows[0]?.id as string | undefined) ?? '';
    const [warehouseRows] = await handle.pool.query<RowDataPacket[]>(
      'select id from warehouses where company_id = ? order by code limit 1',
      [companyId],
    );
    const warehouseId = (warehouseRows[0]?.id as string | undefined) ?? '';

    const now = clock.now();
    const uom = Uom.create({
      id: uuidv7(),
      companyId,
      code: `T${short}`,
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
      sku: `RT${short}`,
      name: 'Returnable widget',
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
      code: `RS${short}`,
      name: 'Return supplier',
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

    const order = await createOrder.execute({
      companyId,
      actorId,
      ip: null,
      supplierPartyId: supplierId,
      warehouseId,
      orderDate: RETURN_DATE,
      lines: [{ itemId, quantity: '10', unitPrice: '12.5', taxRate: '0.13' }],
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
      receiptDate: RETURN_DATE,
      lines: [{ purchaseOrderLineId: approvedOrder.value.lines[0]?.id ?? '', quantity: '6' }],
    });
    if (!receipt.ok) throw new Error(receipt.error.code);
    receiptId = receipt.value.id;
    await submitReceipt.execute(companyId, receiptId, actorId, null);
    await approveReceipt.execute(companyId, receiptId, actorId, null);
    const postedReceipt = await postReceipt.execute({
      companyId,
      id: receiptId,
      actorId,
      ip: null,
    });
    if (!postedReceipt.ok) throw new Error(postedReceipt.error.code);
    receiptLineId = postedReceipt.value.lines[0]?.id ?? '';
  });

  afterAll(async () => {
    if (actorId) {
      const docs = [receiptId, ...returnIds, ...invoiceIds].filter((id) => id.length > 0);
      const [originals] = await handle.pool.query<RowDataPacket[]>(
        "select id from journal_entries where source_type in ('goods_receipt','purchase_invoice','purchase_return') and source_id in (?)",
        [docs],
      );
      const journalIds = originals.map((row) => row.id as string);
      if (journalIds.length > 0) {
        await handle.pool.query('delete from ledger_entries where journal_entry_id in (?)', [
          journalIds,
        ]);
        await handle.pool.query('delete from journal_entries where id in (?)', [journalIds]);
      }
      await handle.pool.query('delete from open_items where party_id = ?', [supplierId]);
      if (invoiceIds.length > 0) {
        await handle.pool.query(
          'delete from purchase_invoice_lines where purchase_invoice_id in (?)',
          [invoiceIds],
        );
        await handle.pool.query('delete from purchase_invoices where id in (?)', [invoiceIds]);
      }
      if (returnIds.length > 0) {
        await handle.pool.query(
          'delete from purchase_return_lines where purchase_return_id in (?)',
          [returnIds],
        );
        await handle.pool.query('delete from purchase_returns where id in (?)', [returnIds]);
      }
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

  it('returns part of a receipt and posts it: stock out, accrual out', async () => {
    const created = await createReturn.execute({
      companyId,
      actorId,
      ip: null,
      goodsReceiptId: receiptId,
      returnDate: RETURN_DATE,
      lines: [{ goodsReceiptLineId: receiptLineId, quantity: '2' }],
    });
    if (!created.ok) throw new Error(`expected the return: ${created.error.code}`);
    const draft = created.value;
    returnIds.push(draft.id);
    expect(draft.docNo).toMatch(/^PR-/);
    expect(draft.netAmount).toBe('25.000000');
    expect(draft.taxAmount).toBe('3.250000');
    expect(draft.grossAmount).toBe('28.250000');

    await submitReturn.execute(companyId, draft.id, actorId, null);
    await approveReturn.execute(companyId, draft.id, actorId, null);
    const posted = await postReturn.execute({ companyId, id: draft.id, actorId, ip: null });
    if (!posted.ok) throw new Error(`expected the return to post: ${posted.error.code}`);
    expect(posted.value.status).toBe('posted');

    const [balanceRows] = await handle.pool.query<RowDataPacket[]>(
      'select qty, total_value from inventory_balances where item_id = ?',
      [itemId],
    );
    expect(String(balanceRows[0]?.qty)).toBe('4.000000');
    expect(String(balanceRows[0]?.total_value)).toBe('50.000000');

    const [issueRows] = await handle.pool.query<RowDataPacket[]>(
      "select qty_delta, unit_cost, amount_delta from stock_transactions where item_id = ? and movement_type = 'issue'",
      [itemId],
    );
    expect(issueRows).toHaveLength(1);
    expect(String(issueRows[0]?.qty_delta)).toBe('-2.000000');
    expect(String(issueRows[0]?.unit_cost)).toBe('12.500000');
    expect(String(issueRows[0]?.amount_delta)).toBe('-25.000000');

    const [lineRows] = await handle.pool.query<RowDataPacket[]>(
      'select invoiced_qty, returned_qty from goods_receipt_lines where goods_receipt_id = ?',
      [receiptId],
    );
    expect(String(lineRows[0]?.returned_qty)).toBe('2.000000');
    expect(String(lineRows[0]?.invoiced_qty)).toBe('0.000000');

    const [journalRows] = await handle.pool.query<RowDataPacket[]>(
      "select id from journal_entries where source_type = 'purchase_return' and source_id = ?",
      [draft.id],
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
    expect(String(byCode.get('2202')?.debit)).toBe('28.250000');
    expect(String(byCode.get('1405')?.credit)).toBe('25.000000');
    expect(String(byCode.get('222101')?.credit)).toBe('3.250000');
  });

  it('refuses to return more than the receipt can give back', async () => {
    const created = await createReturn.execute({
      companyId,
      actorId,
      ip: null,
      goodsReceiptId: receiptId,
      returnDate: RETURN_DATE,
      lines: [{ goodsReceiptLineId: receiptLineId, quantity: '5' }],
    });
    expect(created.ok).toBe(false);
    if (created.ok) return;
    expect(created.error.code).toBe('PURCHASING.OVER_RETURN');
  });

  it('refuses to return goods that are invoiced', async () => {
    const invoice = await createInvoice.execute({
      companyId,
      actorId,
      ip: null,
      goodsReceiptId: receiptId,
      invoiceDate: RETURN_DATE,
      lines: [
        { goodsReceiptLineId: receiptLineId, quantity: '4', unitPrice: '12.5', taxRate: '0.13' },
      ],
    });
    if (!invoice.ok) throw new Error(invoice.error.code);
    invoiceIds.push(invoice.value.id);
    await submitInvoice.execute(companyId, invoice.value.id, actorId, null);
    await approveInvoice.execute(companyId, invoice.value.id, actorId, null);
    const posted = await postInvoice.execute({
      companyId,
      id: invoice.value.id,
      actorId,
      ip: null,
    });
    if (!posted.ok) throw new Error(`expected the invoice to post: ${posted.error.code}`);

    const created = await createReturn.execute({
      companyId,
      actorId,
      ip: null,
      goodsReceiptId: receiptId,
      returnDate: RETURN_DATE,
      lines: [{ goodsReceiptLineId: receiptLineId, quantity: '1' }],
    });
    expect(created.ok).toBe(false);
    if (created.ok) return;
    expect(created.error.code).toBe('PURCHASING.OVER_RETURN');
  });
});

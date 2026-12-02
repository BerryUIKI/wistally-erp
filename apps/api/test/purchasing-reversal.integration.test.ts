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
  MappingAccountResolver,
  PostGoodsReceiptUseCase,
  PostPurchaseInvoiceUseCase,
  PostingService,
  ReverseGoodsReceiptUseCase,
  ReversePurchaseInvoiceUseCase,
  SubmitGoodsReceiptUseCase,
  SubmitPurchaseInvoiceUseCase,
  SubmitPurchaseOrderUseCase,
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
  DrizzleUnitOfWork,
  DrizzleWarehouseRepository,
  createDatabase,
} from '@wistally/db';
import { Item, Party, Uom } from '@wistally/domain';
import { FixedClock, UuidV7Generator, uuidv7 } from '@wistally/kernel';

const DATABASE_URL = process.env.DATABASE_URL;
const describeIfDatabase = DATABASE_URL ? describe : describe.skip;

const RECEIPT_DATE = '2026-12-12';
const INVOICE_DATE = '2026-12-13';

describeIfDatabase('purchasing: document reversal', () => {
  let handle: DatabaseHandle;
  let unitOfWork: DrizzleUnitOfWork;
  let reverseReceipt: ReverseGoodsReceiptUseCase;
  let reverseInvoice: ReversePurchaseInvoiceUseCase;
  let submitReceipt: SubmitGoodsReceiptUseCase;
  let approveReceipt: ApproveGoodsReceiptUseCase;
  let postReceipt: PostGoodsReceiptUseCase;
  let submitInvoice: SubmitPurchaseInvoiceUseCase;
  let approveInvoice: ApprovePurchaseInvoiceUseCase;
  let postInvoice: PostPurchaseInvoiceUseCase;
  let companyId: string;
  let supplierId: string;
  let itemId: string;
  let uomId: string;
  let actorId: string;
  let receiptId = '';
  let invoiceId = '';
  let orderLineId = '';

  const short = Date.now().toString(36).slice(-5).toUpperCase();
  const receiptIds: string[] = [];
  const invoiceIds: string[] = [];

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
    const clock = new FixedClock(new Date(`${RECEIPT_DATE}T02:00:00.000Z`));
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
    submitReceipt = new SubmitGoodsReceiptUseCase(unitOfWork, receipts, audit, clock, ids);
    approveReceipt = new ApproveGoodsReceiptUseCase(unitOfWork, receipts, audit, clock, ids);
    postReceipt = new PostGoodsReceiptUseCase(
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
    const createInvoice = new CreatePurchaseInvoiceUseCase(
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
    reverseReceipt = new ReverseGoodsReceiptUseCase(
      unitOfWork,
      receipts,
      companies,
      sequences,
      audit,
      clock,
      ids,
    );
    reverseInvoice = new ReversePurchaseInvoiceUseCase(
      unitOfWork,
      invoices,
      openItems,
      companies,
      sequences,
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
      code: `R${short}`,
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
      sku: `RV${short}`,
      name: 'Reversible widget',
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
      code: `RP${short}`,
      name: 'Reversal supplier',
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
      orderDate: RECEIPT_DATE,
      lines: [{ itemId, quantity: '10', unitPrice: '12.5', taxRate: '0.13' }],
    });
    if (!order.ok) throw new Error(order.error.code);
    await submitOrder.execute(companyId, order.value.id, actorId, null);
    const approvedOrder = await approveOrder.execute(companyId, order.value.id, actorId, null);
    if (!approvedOrder.ok) throw new Error(approvedOrder.error.code);
    orderLineId = approvedOrder.value.lines[0]?.id ?? '';

    const receipt = await createReceipt.execute({
      companyId,
      actorId,
      ip: null,
      purchaseOrderId: order.value.id,
      receiptDate: RECEIPT_DATE,
      lines: [{ purchaseOrderLineId: orderLineId, quantity: '6' }],
    });
    if (!receipt.ok) throw new Error(receipt.error.code);
    receiptId = receipt.value.id;
    receiptIds.push(receiptId);
    await submitReceipt.execute(companyId, receiptId, actorId, null);
    await approveReceipt.execute(companyId, receiptId, actorId, null);
    const postedReceipt = await postReceipt.execute({
      companyId,
      id: receiptId,
      actorId,
      ip: null,
    });
    if (!postedReceipt.ok) throw new Error(postedReceipt.error.code);

    const receiptLine = postedReceipt.value.lines[0];
    const invoice = await createInvoice.execute({
      companyId,
      actorId,
      ip: null,
      goodsReceiptId: receiptId,
      invoiceDate: INVOICE_DATE,
      lines: [
        {
          goodsReceiptLineId: receiptLine?.id ?? '',
          quantity: '6',
          unitPrice: '13',
          taxRate: '0.13',
        },
      ],
    });
    if (!invoice.ok) throw new Error(invoice.error.code);
    invoiceId = invoice.value.id;
    invoiceIds.push(invoiceId);
    await submitInvoice.execute(companyId, invoiceId, actorId, null);
    await approveInvoice.execute(companyId, invoiceId, actorId, null);
    const postedInvoice = await postInvoice.execute({
      companyId,
      id: invoiceId,
      actorId,
      ip: null,
    });
    if (!postedInvoice.ok) throw new Error(postedInvoice.error.code);
  });

  afterAll(async () => {
    if (actorId) {
      const ids = [...receiptIds, ...invoiceIds];
      let originalEntries: string[] = [];
      let reversalEntries: string[] = [];
      if (ids.length > 0) {
        const [ownRows] = await handle.pool.query<RowDataPacket[]>(
          "select id from journal_entries where source_type in ('goods_receipt','purchase_invoice') and source_id in (?)",
          [ids],
        );
        originalEntries = ownRows.map((row) => row.id as string);
        if (originalEntries.length > 0) {
          const [reversalRows] = await handle.pool.query<RowDataPacket[]>(
            "select id from journal_entries where source_type = 'journal_reversal' and source_id in (?)",
            [originalEntries],
          );
          reversalEntries = reversalRows.map((row) => row.id as string);
        }
        const all = [...originalEntries, ...reversalEntries];
        await handle.pool.query('delete from ledger_entries where journal_entry_id in (?)', [all]);
        // Reversals point at their originals, so they go first.
        if (reversalEntries.length > 0) {
          await handle.pool.query('delete from journal_entries where id in (?)', [reversalEntries]);
        }
        if (originalEntries.length > 0) {
          await handle.pool.query('delete from journal_entries where id in (?)', [originalEntries]);
        }
      }
      await handle.pool.query('delete from open_items where party_id = ?', [supplierId]);
      await handle.pool.query(
        'delete from purchase_invoice_lines where purchase_invoice_id in (?)',
        [invoiceIds],
      );
      await handle.pool.query('delete from purchase_invoices where id in (?)', [invoiceIds]);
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

  it('refuses to reverse a receipt whose goods are still invoiced', async () => {
    const opened = await reverseReceipt.execute({
      companyId,
      id: receiptId,
      actorId,
      ip: null,
      reason: 'Wrong delivery',
    });
    expect(opened.ok).toBe(false);
    if (opened.ok) return;
    expect(opened.error.code).toBe('PURCHASING.RECEIPT_INVOICED');
  });

  it('reverses the invoice: entry reversed, payable removed, quantity released', async () => {
    const opened = await reverseInvoice.execute({
      companyId,
      id: invoiceId,
      actorId,
      ip: null,
      reason: 'Wrong price',
    });
    if (!opened.ok) throw new Error(`expected the reversal draft: ${opened.error.code}`);
    invoiceIds.push(opened.value.id);
    await submitInvoice.execute(companyId, opened.value.id, actorId, null);
    await approveInvoice.execute(companyId, opened.value.id, actorId, null);
    const posted = await postInvoice.execute({
      companyId,
      id: opened.value.id,
      actorId,
      ip: null,
    });
    if (!posted.ok) throw new Error(`expected the reversal to post: ${posted.error.code}`);
    expect(posted.value.status).toBe('posted');

    const [originalRows] = await handle.pool.query<RowDataPacket[]>(
      'select status from purchase_invoices where id = ?',
      [invoiceId],
    );
    expect(String(originalRows[0]?.status)).toBe('reversed');

    const [openItemRows] = await handle.pool.query<RowDataPacket[]>(
      'select id from open_items where source_id = ?',
      [invoiceId],
    );
    expect(openItemRows).toHaveLength(0);

    const [receiptLines] = await handle.pool.query<RowDataPacket[]>(
      'select invoiced_qty from goods_receipt_lines where goods_receipt_id = ?',
      [receiptId],
    );
    expect(String(receiptLines[0]?.invoiced_qty)).toBe('0.000000');

    // The reversing entry mirrors the original: same accounts and sides,
    // negated amounts, so the two together net to zero.
    const [originals] = await handle.pool.query<RowDataPacket[]>(
      "select id from journal_entries where source_type = 'purchase_invoice' and source_id = ?",
      [invoiceId],
    );
    const originalEntryId = originals[0]?.id as string | undefined;
    const [entries] = await handle.pool.query<RowDataPacket[]>(
      `select j.reversal_of_id, sum(le.debit_amount) as debit, sum(le.credit_amount) as credit
         from journal_entries j
         join ledger_entries le on le.journal_entry_id = j.id
        where j.source_type = 'journal_reversal' and j.source_id = ?
        group by j.reversal_of_id`,
      [originalEntryId],
    );
    expect(entries).toHaveLength(1);
    expect(String(entries[0]?.reversal_of_id)).toBe(originalEntryId);
    // A reversal keeps the original's sides and negates the amounts.
    expect(String(entries[0]?.debit)).toBe('-88.140000');
    expect(String(entries[0]?.credit)).toBe('-88.140000');
  });

  it('reverses the receipt: stock out at the original cost, order released', async () => {
    const opened = await reverseReceipt.execute({
      companyId,
      id: receiptId,
      actorId,
      ip: null,
      reason: 'Wrong delivery',
    });
    if (!opened.ok) throw new Error(`expected the reversal draft: ${opened.error.code}`);
    receiptIds.push(opened.value.id);
    await submitReceipt.execute(companyId, opened.value.id, actorId, null);
    await approveReceipt.execute(companyId, opened.value.id, actorId, null);
    const posted = await postReceipt.execute({
      companyId,
      id: opened.value.id,
      actorId,
      ip: null,
    });
    if (!posted.ok) throw new Error(`expected the reversal to post: ${posted.error.code}`);
    expect(posted.value.status).toBe('posted');

    const [balanceRows] = await handle.pool.query<RowDataPacket[]>(
      'select qty, total_value from inventory_balances where item_id = ?',
      [itemId],
    );
    expect(String(balanceRows[0]?.qty)).toBe('0.000000');
    expect(String(balanceRows[0]?.total_value)).toBe('0.000000');

    const [issueRows] = await handle.pool.query<RowDataPacket[]>(
      "select qty_delta, unit_cost, amount_delta from stock_transactions where item_id = ? and movement_type = 'issue'",
      [itemId],
    );
    expect(issueRows).toHaveLength(1);
    expect(String(issueRows[0]?.qty_delta)).toBe('-6.000000');
    // The historical cost, not the average.
    expect(String(issueRows[0]?.unit_cost)).toBe('12.500000');
    expect(String(issueRows[0]?.amount_delta)).toBe('-75.000000');

    const [orderLines] = await handle.pool.query<RowDataPacket[]>(
      'select received_qty from purchase_order_lines where id = ?',
      [orderLineId],
    );
    expect(String(orderLines[0]?.received_qty)).toBe('0.000000');

    const [originalRows] = await handle.pool.query<RowDataPacket[]>(
      'select status from goods_receipts where id = ?',
      [receiptId],
    );
    expect(String(originalRows[0]?.status)).toBe('reversed');
  });

  it('refuses to reverse a receipt twice', async () => {
    const opened = await reverseReceipt.execute({
      companyId,
      id: receiptId,
      actorId,
      ip: null,
    });
    expect(opened.ok).toBe(false);
    if (opened.ok) return;
    expect(opened.error.code).toBe('PURCHASING.RECEIPT_NOT_POSTED');
  });
});

import type { RowDataPacket } from 'mysql2/promise';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import {
  ApproveGoodsReceiptUseCase,
  ApprovePurchaseOrderUseCase,
  CreateGoodsReceiptUseCase,
  CreatePurchaseOrderUseCase,
  GetPurchaseOrderUseCase,
  JournalReverser,
  MappingAccountResolver,
  PostGoodsReceiptUseCase,
  PostingService,
  SubmitGoodsReceiptUseCase,
  SubmitPurchaseOrderUseCase,
} from '@wistally/application';
import type { PurchaseOrderView } from '@wistally/contracts';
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
  DrizzlePartyRepository,
  DrizzlePeriodRepository,
  DrizzlePurchaseOrderRepository,
  DrizzleUnitOfWork,
  DrizzleWarehouseRepository,
  createDatabase,
} from '@wistally/db';
import { Item, Party, Uom } from '@wistally/domain';
import { FixedClock, UuidV7Generator, uuidv7 } from '@wistally/kernel';

const DATABASE_URL = process.env.DATABASE_URL;
const describeIfDatabase = DATABASE_URL ? describe : describe.skip;

/** Inside a month the seeded periods keep open; nothing else posts on it. */
const ENTRY_DATE = '2026-12-10';

describeIfDatabase('purchasing: orders and goods receipts', () => {
  let handle: DatabaseHandle;
  let unitOfWork: DrizzleUnitOfWork;
  let createOrder: CreatePurchaseOrderUseCase;
  let submitOrder: SubmitPurchaseOrderUseCase;
  let approveOrder: ApprovePurchaseOrderUseCase;
  let getOrder: GetPurchaseOrderUseCase;
  let createReceipt: CreateGoodsReceiptUseCase;
  let submitReceipt: SubmitGoodsReceiptUseCase;
  let approveReceipt: ApproveGoodsReceiptUseCase;
  let postReceipt: PostGoodsReceiptUseCase;
  let companyId: string;
  let warehouseId: string;
  let supplierId: string;
  let itemId: string;
  let uomId: string;
  let actorId: string;
  let order: PurchaseOrderView | null = null;

  const short = Date.now().toString(36).slice(-5).toUpperCase();
  const input = { ip: null as string | null };

  beforeAll(async () => {
    handle = createDatabase(DATABASE_URL as string, 4);
    unitOfWork = new DrizzleUnitOfWork(handle.db);

    const orders = new DrizzlePurchaseOrderRepository();
    const receipts = new DrizzleGoodsReceiptRepository();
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

    createOrder = new CreatePurchaseOrderUseCase(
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
    submitOrder = new SubmitPurchaseOrderUseCase(unitOfWork, orders, audit, clock, ids);
    approveOrder = new ApprovePurchaseOrderUseCase(unitOfWork, orders, audit, clock, ids);
    getOrder = new GetPurchaseOrderUseCase(unitOfWork, orders);
    createReceipt = new CreateGoodsReceiptUseCase(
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
    const reverser = new JournalReverser(journals, periods, sequences, ledger, audit, ids);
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
      code: `U${short}`,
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
      sku: `PU${short}`,
      name: 'Purchased widget',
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
      code: `SU${short}`,
      name: 'Integration supplier',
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
  });

  afterAll(async () => {
    if (actorId) {
      await handle.pool.query(
        "delete from ledger_entries where journal_entry_id in (select id from journal_entries where company_id = ? and source_type = 'goods_receipt')",
        [companyId],
      );
      await handle.pool.query(
        "delete from journal_entries where company_id = ? and source_type = 'goods_receipt'",
        [companyId],
      );
      await handle.pool.query('delete from goods_receipts where created_by = ?', [actorId]);
      await handle.pool.query('delete from purchase_orders where created_by = ?', [actorId]);
      await handle.pool.query('delete from stock_transactions where item_id = ?', [itemId]);
      await handle.pool.query('delete from inventory_balances where item_id = ?', [itemId]);
      await handle.pool.query('delete from audit_logs where actor_id = ?', [actorId]);
      await handle.pool.query('delete from items where id = ?', [itemId]);
      await handle.pool.query('delete from uoms where id = ?', [uomId]);
      await handle.pool.query('delete from parties where id = ?', [supplierId]);
    }
    await handle.pool.end();
  });

  async function createDraftOrder(): Promise<PurchaseOrderView> {
    const result = await createOrder.execute({
      companyId,
      actorId,
      ip: null,
      supplierPartyId: supplierId,
      warehouseId,
      orderDate: ENTRY_DATE,
      lines: [{ itemId, quantity: '10', unitPrice: '12.5', taxRate: '0.13' }],
    });
    if (!result.ok) throw new Error(`expected the order to be created: ${result.error.code}`);
    return result.value;
  }

  it('creates a draft order and prices its lines', async () => {
    order = await createDraftOrder();
    expect(order.status).toBe('draft');
    expect(order.docNo).toMatch(/^PO-/);
    expect(order.netAmount).toBe('125.000000');
    expect(order.taxAmount).toBe('16.250000');
    expect(order.grossAmount).toBe('141.250000');
    expect(order.lines[0]?.remainingQuantity).toBe('10.000000');
  });

  it('walks the order to approved', async () => {
    if (!order) throw new Error('the order was not created');
    const submitted = await submitOrder.execute(companyId, order.id, actorId, input.ip);
    if (!submitted.ok) throw new Error(submitted.error.code);
    expect(submitted.value.status).toBe('submitted');

    const approved = await approveOrder.execute(companyId, order.id, actorId, input.ip);
    if (!approved.ok) throw new Error(approved.error.code);
    expect(approved.value.status).toBe('approved');
    order = approved.value;
  });

  it('posts a receipt: stock in, order received, accrual booked', async () => {
    if (!order) throw new Error('the order was approved');
    const created = await createReceipt.execute({
      companyId,
      actorId,
      ip: null,
      purchaseOrderId: order.id,
      receiptDate: ENTRY_DATE,
      lines: [{ purchaseOrderLineId: order.lines[0]?.id ?? '', quantity: '4' }],
    });
    if (!created.ok) throw new Error(`expected the receipt: ${created.error.code}`);
    const receipt = created.value;
    expect(receipt.docNo).toMatch(/^GR-/);
    expect(receipt.netAmount).toBe('50.000000');
    expect(receipt.taxAmount).toBe('6.500000');
    expect(receipt.grossAmount).toBe('56.500000');

    const submitted = await submitReceipt.execute(companyId, receipt.id, actorId, null);
    if (!submitted.ok) throw new Error(submitted.error.code);
    const approved = await approveReceipt.execute(companyId, receipt.id, actorId, null);
    if (!approved.ok) throw new Error(approved.error.code);

    const posted = await postReceipt.execute({
      companyId,
      id: receipt.id,
      actorId,
      ip: null,
    });
    if (!posted.ok) throw new Error(`expected the receipt to post: ${posted.error.code}`);
    expect(posted.value.status).toBe('posted');
    expect(posted.value.postedBy).toBe(actorId);

    const [balanceRows] = await handle.pool.query<RowDataPacket[]>(
      'select qty, total_value from inventory_balances where company_id = ? and warehouse_id = ? and item_id = ?',
      [companyId, warehouseId, itemId],
    );
    expect(String(balanceRows[0]?.qty)).toBe('4.000000');
    expect(String(balanceRows[0]?.total_value)).toBe('50.000000');

    const [transactionRows] = await handle.pool.query<RowDataPacket[]>(
      'select qty_delta, unit_cost, amount_delta, source_type from stock_transactions where item_id = ?',
      [itemId],
    );
    expect(transactionRows).toHaveLength(1);
    expect(String(transactionRows[0]?.qty_delta)).toBe('4.000000');
    expect(String(transactionRows[0]?.unit_cost)).toBe('12.500000');
    expect(String(transactionRows[0]?.amount_delta)).toBe('50.000000');
    expect(String(transactionRows[0]?.source_type)).toBe('purchase_receipt');

    const [journalRows] = await handle.pool.query<RowDataPacket[]>(
      "select id, status from journal_entries where company_id = ? and source_type = 'goods_receipt' and source_id = ?",
      [companyId, receipt.id],
    );
    expect(journalRows).toHaveLength(1);
    expect(String(journalRows[0]?.status)).toBe('posted');

    const [lineRows] = await handle.pool.query<RowDataPacket[]>(
      `select a.code, le.debit_amount, le.credit_amount
         from ledger_entries le
         join accounts a on a.id = le.account_id
        where le.journal_entry_id = ?
        order by a.code`,
      [journalRows[0]?.id],
    );
    // Rule 1 of docs/03 §5.3: inventory and pending input VAT against GRNI.
    const byCode = new Map(lineRows.map((row) => [String(row.code), row]));
    expect(String(byCode.get('1405')?.debit_amount)).toBe('50.000000');
    expect(String(byCode.get('1405')?.credit_amount)).toBe('0.000000');
    expect(String(byCode.get('222101')?.debit_amount)).toBe('6.500000');

    const [totals] = await handle.pool.query<RowDataPacket[]>(
      `select sum(debit_amount) as debit, sum(credit_amount) as credit
         from ledger_entries where journal_entry_id = ?`,
      [journalRows[0]?.id],
    );
    expect(String(totals[0]?.debit)).toBe('56.500000');
    expect(String(totals[0]?.credit)).toBe('56.500000');

    const reloaded = await getOrder.execute(companyId, order.id);
    if (!reloaded.ok) throw new Error(reloaded.error.code);
    expect(reloaded.value.lines[0]?.receivedQuantity).toBe('4.000000');
    expect(reloaded.value.lines[0]?.remainingQuantity).toBe('6.000000');
    order = reloaded.value;
  });

  it('refuses a receipt beyond what is still outstanding', async () => {
    if (!order) throw new Error('the order was approved');
    const created = await createReceipt.execute({
      companyId,
      actorId,
      ip: null,
      purchaseOrderId: order.id,
      receiptDate: ENTRY_DATE,
      lines: [{ purchaseOrderLineId: order.lines[0]?.id ?? '', quantity: '7' }],
    });
    expect(created.ok).toBe(false);
    if (created.ok) return;
    expect(created.error.code).toBe('PURCHASING.OVER_RECEIPT');
  });
});

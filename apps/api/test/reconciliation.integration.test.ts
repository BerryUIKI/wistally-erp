import type { RowDataPacket } from 'mysql2/promise';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import {
  ApproveDeliveryUseCase,
  ApproveGoodsReceiptUseCase,
  ApprovePurchaseInvoiceUseCase,
  ApprovePurchaseOrderUseCase,
  ApproveReceiptUseCase,
  ApproveSalesInvoiceUseCase,
  ApproveSalesOrderUseCase,
  CreateDeliveryUseCase,
  CreateGoodsReceiptUseCase,
  CreatePurchaseInvoiceUseCase,
  CreatePurchaseOrderUseCase,
  CreateReceiptUseCase,
  CreateSalesInvoiceUseCase,
  CreateSalesOrderUseCase,
  GetAgingUseCase,
  GetLatestReconciliationUseCase,
  JournalReverser,
  MappingAccountResolver,
  PostDeliveryUseCase,
  PostGoodsReceiptUseCase,
  PostPurchaseInvoiceUseCase,
  PostReceiptUseCase,
  PostSalesInvoiceUseCase,
  PostingService,
  RunReconciliationUseCase,
  SubmitDeliveryUseCase,
  SubmitGoodsReceiptUseCase,
  SubmitPurchaseInvoiceUseCase,
  SubmitPurchaseOrderUseCase,
  SubmitReceiptUseCase,
  SubmitSalesInvoiceUseCase,
  SubmitSalesOrderUseCase,
} from '@wistally/application';
import {
  type DatabaseHandle,
  DrizzleAccountMappingRepository,
  DrizzleAccountRepository,
  DrizzleAllocationRepository,
  DrizzleAuditLogRepository,
  DrizzleCatalogRepository,
  DrizzleCompanyRepository,
  DrizzleDeliveryRepository,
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
  DrizzleReceiptRepository,
  DrizzleReconciliationRepository,
  DrizzleSalesInvoiceRepository,
  DrizzleSalesOrderRepository,
  DrizzleUnitOfWork,
  DrizzleWarehouseRepository,
  createDatabase,
} from '@wistally/db';
import { Item, JournalEntry, OpenItem, Party, Uom } from '@wistally/domain';
import { FixedClock, Money, UuidV7Generator, uuidv7 } from '@wistally/kernel';

const DATABASE_URL = process.env.DATABASE_URL;
const describeIfDatabase = DATABASE_URL ? describe : describe.skip;

const AS_OF = '2026-12-20';
const UNIT_PRICE = '12.5';
const TAX_RATE = '0.13';
const INVOICE_GROSS = '42.375000';

describeIfDatabase('reconciliation and aging', () => {
  let handle: DatabaseHandle;
  let unitOfWork: DrizzleUnitOfWork;
  let openItems: DrizzleOpenItemRepository;
  let journals: DrizzleJournalEntryRepository;
  let reconciliationRepository: DrizzleReconciliationRepository;

  let runReconciliation: RunReconciliationUseCase;
  let latestReconciliation: GetLatestReconciliationUseCase;
  let getAging: GetAgingUseCase;

  let createSalesOrder: CreateSalesOrderUseCase;
  let submitSalesOrder: SubmitSalesOrderUseCase;
  let approveSalesOrder: ApproveSalesOrderUseCase;
  let createDelivery: CreateDeliveryUseCase;
  let submitDelivery: SubmitDeliveryUseCase;
  let approveDelivery: ApproveDeliveryUseCase;
  let postDelivery: PostDeliveryUseCase;
  let createSalesInvoice: CreateSalesInvoiceUseCase;
  let submitSalesInvoice: SubmitSalesInvoiceUseCase;
  let approveSalesInvoice: ApproveSalesInvoiceUseCase;
  let postSalesInvoice: PostSalesInvoiceUseCase;

  let createPurchaseOrder: CreatePurchaseOrderUseCase;
  let submitPurchaseOrder: SubmitPurchaseOrderUseCase;
  let approvePurchaseOrder: ApprovePurchaseOrderUseCase;
  let createGoodsReceipt: CreateGoodsReceiptUseCase;
  let submitGoodsReceipt: SubmitGoodsReceiptUseCase;
  let approveGoodsReceipt: ApproveGoodsReceiptUseCase;
  let postGoodsReceipt: PostGoodsReceiptUseCase;
  let createPurchaseInvoice: CreatePurchaseInvoiceUseCase;
  let submitPurchaseInvoice: SubmitPurchaseInvoiceUseCase;
  let approvePurchaseInvoice: ApprovePurchaseInvoiceUseCase;
  let postPurchaseInvoice: PostPurchaseInvoiceUseCase;

  let createReceipt: CreateReceiptUseCase;
  let submitReceipt: SubmitReceiptUseCase;
  let approveReceipt: ApproveReceiptUseCase;
  let postReceipt: PostReceiptUseCase;

  let companyId: string;
  let warehouseId: string;
  let actorId: string;
  let itemId: string;
  let uomId: string;
  let customerId: string;
  let supplierId: string;
  let agingPartyId: string;

  let salesInvoiceId = '';
  let receiptId = '';
  let salesOpenItemId = '';
  let orphanEntryId = '';

  const orderIds: string[] = [];
  const deliveryIds: string[] = [];
  const invoiceIds: string[] = [];
  const purchaseOrderIds: string[] = [];
  const purchaseReceiptIds: string[] = [];
  const purchaseInvoiceIds: string[] = [];
  const receiptIds: string[] = [];
  const syntheticPartyIds: string[] = [];

  const short = Date.now().toString(36).slice(-5).toUpperCase();

  async function runChecks() {
    const result = await runReconciliation.execute({
      companyId,
      trigger: 'manual',
      runBy: actorId,
      actorId,
      ip: null,
    });
    if (!result.ok) throw new Error(`reconciliation: ${result.error.code}`);
    return result.value;
  }

  async function sellAndInvoice(quantity: string): Promise<string> {
    const order = await createSalesOrder.execute({
      companyId,
      actorId,
      ip: null,
      customerPartyId: customerId,
      warehouseId,
      orderDate: AS_OF,
      lines: [{ itemId, quantity, unitPrice: UNIT_PRICE, taxRate: TAX_RATE }],
    });
    if (!order.ok) throw new Error(`order: ${order.error.code}`);
    orderIds.push(order.value.id);
    await submitSalesOrder.execute(companyId, order.value.id, actorId, null);
    const approved = await approveSalesOrder.execute(companyId, order.value.id, actorId, null);
    if (!approved.ok) throw new Error(`approve order: ${approved.error.code}`);

    const delivery = await createDelivery.execute({
      companyId,
      actorId,
      ip: null,
      salesOrderId: order.value.id,
      deliveryDate: AS_OF,
      lines: [{ salesOrderLineId: order.value.lines[0]?.id ?? '', quantity }],
    });
    if (!delivery.ok) throw new Error(`delivery: ${delivery.error.code}`);
    deliveryIds.push(delivery.value.id);
    await submitDelivery.execute(companyId, delivery.value.id, actorId, null);
    await approveDelivery.execute(companyId, delivery.value.id, actorId, null);
    const postedDelivery = await postDelivery.execute({
      companyId,
      id: delivery.value.id,
      actorId,
      ip: null,
    });
    if (!postedDelivery.ok) throw new Error(`post delivery: ${postedDelivery.error.code}`);

    const invoice = await createSalesInvoice.execute({
      companyId,
      actorId,
      ip: null,
      deliveryId: delivery.value.id,
      invoiceDate: AS_OF,
      lines: [
        {
          deliveryLineId: delivery.value.lines[0]?.id ?? '',
          quantity,
          unitPrice: UNIT_PRICE,
          taxRate: TAX_RATE,
        },
      ],
    });
    if (!invoice.ok) throw new Error(`invoice: ${invoice.error.code}`);
    invoiceIds.push(invoice.value.id);
    await submitSalesInvoice.execute(companyId, invoice.value.id, actorId, null);
    await approveSalesInvoice.execute(companyId, invoice.value.id, actorId, null);
    const postedInvoice = await postSalesInvoice.execute({
      companyId,
      id: invoice.value.id,
      actorId,
      ip: null,
    });
    if (!postedInvoice.ok) throw new Error(`post invoice: ${postedInvoice.error.code}`);
    return invoice.value.id;
  }

  beforeAll(async () => {
    handle = createDatabase(DATABASE_URL as string, 4);
    unitOfWork = new DrizzleUnitOfWork(handle.db);

    const salesOrders = new DrizzleSalesOrderRepository();
    const deliveries = new DrizzleDeliveryRepository();
    const invoices = new DrizzleSalesInvoiceRepository();
    const purchaseOrders = new DrizzlePurchaseOrderRepository();
    const goodsReceipts = new DrizzleGoodsReceiptRepository();
    const purchaseInvoices = new DrizzlePurchaseInvoiceRepository();
    const receipts = new DrizzleReceiptRepository();
    const allocations = new DrizzleAllocationRepository();
    openItems = new DrizzleOpenItemRepository();
    journals = new DrizzleJournalEntryRepository();
    reconciliationRepository = new DrizzleReconciliationRepository();
    const parties = new DrizzlePartyRepository();
    const warehouses = new DrizzleWarehouseRepository();
    const items = new DrizzleItemRepository();
    const catalog = new DrizzleCatalogRepository();
    const companies = new DrizzleCompanyRepository();
    const sequences = new DrizzleDocumentSequenceRepository();
    const audit = new DrizzleAuditLogRepository();
    const inventory = new DrizzleInventoryRepository();
    const ledger = new DrizzleLedgerRepository();
    const accounts = new DrizzleAccountRepository();
    const mappings = new DrizzleAccountMappingRepository();
    const periods = new DrizzlePeriodRepository();
    const clock = new FixedClock(new Date(`${AS_OF}T02:00:00.000Z`));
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

    createSalesOrder = new CreateSalesOrderUseCase(
      unitOfWork,
      salesOrders,
      parties,
      warehouses,
      items,
      companies,
      sequences,
      audit,
      clock,
      ids,
    );
    submitSalesOrder = new SubmitSalesOrderUseCase(unitOfWork, salesOrders, audit, clock, ids);
    approveSalesOrder = new ApproveSalesOrderUseCase(
      unitOfWork,
      salesOrders,
      parties,
      openItems,
      companies,
      audit,
      clock,
      ids,
    );
    createDelivery = new CreateDeliveryUseCase(
      unitOfWork,
      deliveries,
      salesOrders,
      sequences,
      audit,
      clock,
      ids,
    );
    submitDelivery = new SubmitDeliveryUseCase(unitOfWork, deliveries, audit, clock, ids);
    approveDelivery = new ApproveDeliveryUseCase(unitOfWork, deliveries, audit, clock, ids);
    postDelivery = new PostDeliveryUseCase(
      unitOfWork,
      deliveries,
      salesOrders,
      inventory,
      posting,
      reverser,
      companies,
      audit,
      clock,
      ids,
    );
    createSalesInvoice = new CreateSalesInvoiceUseCase(
      unitOfWork,
      invoices,
      deliveries,
      parties,
      sequences,
      audit,
      clock,
      ids,
    );
    submitSalesInvoice = new SubmitSalesInvoiceUseCase(unitOfWork, invoices, audit, clock, ids);
    approveSalesInvoice = new ApproveSalesInvoiceUseCase(unitOfWork, invoices, audit, clock, ids);
    postSalesInvoice = new PostSalesInvoiceUseCase(
      unitOfWork,
      invoices,
      deliveries,
      openItems,
      posting,
      reverser,
      companies,
      audit,
      clock,
      ids,
    );

    createPurchaseOrder = new CreatePurchaseOrderUseCase(
      unitOfWork,
      purchaseOrders,
      parties,
      warehouses,
      items,
      companies,
      sequences,
      audit,
      clock,
      ids,
    );
    submitPurchaseOrder = new SubmitPurchaseOrderUseCase(
      unitOfWork,
      purchaseOrders,
      audit,
      clock,
      ids,
    );
    approvePurchaseOrder = new ApprovePurchaseOrderUseCase(
      unitOfWork,
      purchaseOrders,
      audit,
      clock,
      ids,
    );
    createGoodsReceipt = new CreateGoodsReceiptUseCase(
      unitOfWork,
      goodsReceipts,
      purchaseOrders,
      sequences,
      audit,
      clock,
      ids,
    );
    submitGoodsReceipt = new SubmitGoodsReceiptUseCase(
      unitOfWork,
      goodsReceipts,
      audit,
      clock,
      ids,
    );
    approveGoodsReceipt = new ApproveGoodsReceiptUseCase(
      unitOfWork,
      goodsReceipts,
      audit,
      clock,
      ids,
    );
    postGoodsReceipt = new PostGoodsReceiptUseCase(
      unitOfWork,
      goodsReceipts,
      purchaseOrders,
      inventory,
      posting,
      reverser,
      companies,
      audit,
      clock,
      ids,
    );
    createPurchaseInvoice = new CreatePurchaseInvoiceUseCase(
      unitOfWork,
      purchaseInvoices,
      goodsReceipts,
      parties,
      sequences,
      audit,
      clock,
      ids,
    );
    submitPurchaseInvoice = new SubmitPurchaseInvoiceUseCase(
      unitOfWork,
      purchaseInvoices,
      audit,
      clock,
      ids,
    );
    approvePurchaseInvoice = new ApprovePurchaseInvoiceUseCase(
      unitOfWork,
      purchaseInvoices,
      audit,
      clock,
      ids,
    );
    postPurchaseInvoice = new PostPurchaseInvoiceUseCase(
      unitOfWork,
      purchaseInvoices,
      goodsReceipts,
      openItems,
      posting,
      reverser,
      companies,
      audit,
      clock,
      ids,
    );

    createReceipt = new CreateReceiptUseCase(
      unitOfWork,
      receipts,
      parties,
      companies,
      sequences,
      audit,
      clock,
      ids,
    );
    submitReceipt = new SubmitReceiptUseCase(unitOfWork, receipts, audit, clock, ids);
    approveReceipt = new ApproveReceiptUseCase(unitOfWork, receipts, audit, clock, ids);
    postReceipt = new PostReceiptUseCase(
      unitOfWork,
      receipts,
      allocations,
      posting,
      reverser,
      companies,
      audit,
      clock,
      ids,
    );

    runReconciliation = new RunReconciliationUseCase(
      unitOfWork,
      companies,
      accounts,
      mappings,
      ledger,
      inventory,
      reconciliationRepository,
      audit,
      clock,
      ids,
    );
    latestReconciliation = new GetLatestReconciliationUseCase(unitOfWork, reconciliationRepository);
    getAging = new GetAgingUseCase(unitOfWork, openItems, companies, clock);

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
      code: `RU${short}`,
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
      sku: `RC${short}`,
      name: 'Reconciliation widget',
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

    const makeParty = async (code: string, name: string, roles: ('customer' | 'supplier')[]) => {
      const party = Party.create({
        id: uuidv7(),
        companyId,
        code,
        name,
        kind: 'company',
        taxNo: null,
        roles,
        creditLimit: null,
        creditLimitCurrency: 'CNY',
        paymentTermsDays: 0,
        notes: null,
        contacts: [],
        addresses: [],
        actorId,
        now,
      });
      if (!party.ok) throw new Error('expected the party to be valid');
      await unitOfWork.transaction((tx) => parties.insert(tx, party.value));
      return party.value.snapshot.id;
    };
    customerId = await makeParty(`RC${short}`, 'Reconciliation customer', ['customer']);
    supplierId = await makeParty(`RP${short}`, 'Reconciliation supplier', ['supplier']);
    agingPartyId = await makeParty(`RA${short}`, 'Aging customer', ['customer']);

    // Buy the stock first: a manual movement would leave the inventory
    // account untouched, and the value check would (correctly) fail.
    const purchaseOrder = await createPurchaseOrder.execute({
      companyId,
      actorId,
      ip: null,
      supplierPartyId: supplierId,
      warehouseId,
      orderDate: AS_OF,
      lines: [{ itemId, quantity: '10', unitPrice: '10', taxRate: TAX_RATE }],
    });
    if (!purchaseOrder.ok) throw new Error(`purchase order: ${purchaseOrder.error.code}`);
    purchaseOrderIds.push(purchaseOrder.value.id);
    await submitPurchaseOrder.execute(companyId, purchaseOrder.value.id, actorId, null);
    await approvePurchaseOrder.execute(companyId, purchaseOrder.value.id, actorId, null);

    const goodsReceipt = await createGoodsReceipt.execute({
      companyId,
      actorId,
      ip: null,
      purchaseOrderId: purchaseOrder.value.id,
      receiptDate: AS_OF,
      lines: [{ purchaseOrderLineId: purchaseOrder.value.lines[0]?.id ?? '', quantity: '10' }],
    });
    if (!goodsReceipt.ok) throw new Error(`goods receipt: ${goodsReceipt.error.code}`);
    purchaseReceiptIds.push(goodsReceipt.value.id);
    await submitGoodsReceipt.execute(companyId, goodsReceipt.value.id, actorId, null);
    await approveGoodsReceipt.execute(companyId, goodsReceipt.value.id, actorId, null);
    const postedReceipt = await postGoodsReceipt.execute({
      companyId,
      id: goodsReceipt.value.id,
      actorId,
      ip: null,
    });
    if (!postedReceipt.ok) throw new Error(`post goods receipt: ${postedReceipt.error.code}`);

    const purchaseInvoice = await createPurchaseInvoice.execute({
      companyId,
      actorId,
      ip: null,
      goodsReceiptId: goodsReceipt.value.id,
      invoiceDate: AS_OF,
      lines: [
        {
          goodsReceiptLineId: goodsReceipt.value.lines[0]?.id ?? '',
          quantity: '10',
          unitPrice: '10',
          taxRate: TAX_RATE,
        },
      ],
    });
    if (!purchaseInvoice.ok) throw new Error(`purchase invoice: ${purchaseInvoice.error.code}`);
    purchaseInvoiceIds.push(purchaseInvoice.value.id);
    await submitPurchaseInvoice.execute(companyId, purchaseInvoice.value.id, actorId, null);
    await approvePurchaseInvoice.execute(companyId, purchaseInvoice.value.id, actorId, null);
    const postedInvoice = await postPurchaseInvoice.execute({
      companyId,
      id: purchaseInvoice.value.id,
      actorId,
      ip: null,
    });
    if (!postedInvoice.ok) throw new Error(`post purchase invoice: ${postedInvoice.error.code}`);
  });

  afterAll(async () => {
    if (actorId) {
      const documents = [
        ...invoiceIds,
        ...deliveryIds,
        ...purchaseInvoiceIds,
        ...purchaseReceiptIds,
        ...receiptIds,
      ].filter((id) => id.length > 0);
      if (documents.length > 0) {
        const [ownRows] = await handle.pool.query<RowDataPacket[]>(
          `select id from journal_entries
            where source_type in ('sales_invoice','delivery','purchase_invoice','goods_receipt','receipt')
              and source_id in (?)`,
          [documents],
        );
        const entries = ownRows.map((row) => row.id as string);
        if (entries.length > 0) {
          await handle.pool.query('delete from ledger_entries where journal_entry_id in (?)', [
            entries,
          ]);
          await handle.pool.query('delete from journal_entry_lines where journal_entry_id in (?)', [
            entries,
          ]);
          await handle.pool.query('delete from journal_entries where id in (?)', [entries]);
        }
      }
      if (orphanEntryId.length > 0) {
        await handle.pool.query('delete from journal_entry_lines where journal_entry_id = ?', [
          orphanEntryId,
        ]);
        await handle.pool.query('delete from journal_entries where id = ?', [orphanEntryId]);
      }
      if (receiptIds.length > 0) {
        await handle.pool.query('delete from allocations where receipt_id in (?)', [receiptIds]);
        await handle.pool.query('delete from receipts where id in (?)', [receiptIds]);
      }
      await handle.pool.query('delete from reconciliation_reports where company_id = ?', [
        companyId,
      ]);
      await handle.pool.query('delete from open_items where party_id in (?)', [
        [customerId, supplierId, agingPartyId, ...syntheticPartyIds],
      ]);

      if (invoiceIds.length > 0) {
        await handle.pool.query('delete from sales_invoice_lines where sales_invoice_id in (?)', [
          invoiceIds,
        ]);
        await handle.pool.query('delete from sales_invoices where id in (?)', [invoiceIds]);
      }
      if (deliveryIds.length > 0) {
        await handle.pool.query('delete from delivery_lines where delivery_id in (?)', [
          deliveryIds,
        ]);
        await handle.pool.query('delete from deliveries where id in (?)', [deliveryIds]);
      }
      if (orderIds.length > 0) {
        await handle.pool.query('delete from sales_order_lines where sales_order_id in (?)', [
          orderIds,
        ]);
        await handle.pool.query('delete from sales_orders where id in (?)', [orderIds]);
      }
      if (purchaseInvoiceIds.length > 0) {
        await handle.pool.query(
          'delete from purchase_invoice_lines where purchase_invoice_id in (?)',
          [purchaseInvoiceIds],
        );
        await handle.pool.query('delete from purchase_invoices where id in (?)', [
          purchaseInvoiceIds,
        ]);
      }
      if (purchaseReceiptIds.length > 0) {
        await handle.pool.query('delete from goods_receipt_lines where goods_receipt_id in (?)', [
          purchaseReceiptIds,
        ]);
        await handle.pool.query('delete from goods_receipts where id in (?)', [purchaseReceiptIds]);
      }
      if (purchaseOrderIds.length > 0) {
        await handle.pool.query('delete from purchase_order_lines where purchase_order_id in (?)', [
          purchaseOrderIds,
        ]);
        await handle.pool.query('delete from purchase_orders where id in (?)', [purchaseOrderIds]);
      }

      await handle.pool.query('delete from stock_transactions where item_id = ?', [itemId]);
      await handle.pool.query('delete from inventory_balances where item_id = ?', [itemId]);
      await handle.pool.query('delete from audit_logs where actor_id = ?', [actorId]);
      await handle.pool.query('delete from items where id = ?', [itemId]);
      await handle.pool.query('delete from uoms where id = ?', [uomId]);
      await handle.pool.query('delete from parties where id in (?)', [
        [customerId, supplierId, agingPartyId, ...syntheticPartyIds],
      ]);
    }
    await handle.pool.end();
  });

  it('passes every check on a clean set of books and stores the report', async () => {
    const report = await runChecks();
    expect(report.status).toBe('passed');
    expect(report.checks).toHaveLength(8);
    expect(report.checks.filter((check) => check.status === 'failed')).toHaveLength(0);

    const latest = await latestReconciliation.execute(companyId);
    expect(latest?.id).toBe(report.id);
  });

  it('reconciles a posted invoice and puts it in the not-due bucket', async () => {
    salesInvoiceId = await sellAndInvoice('3');
    const item = await unitOfWork.transaction((tx) =>
      openItems.findBySource(tx, companyId, 'sales_invoice', salesInvoiceId),
    );
    if (!item) throw new Error('expected a receivable');
    salesOpenItemId = item.snapshot.id;
    expect(item.snapshot.remainingAmount.toStorageString()).toBe(INVOICE_GROSS);

    const report = await runChecks();
    expect(report.status).toBe('passed');
    expect(report.checks.find((check) => check.key === 'ar_balance')?.status).toBe('passed');

    const aging = await getAging.execute(companyId, { type: 'receivable' });
    if (!aging.ok) throw new Error(aging.error.code);
    expect(aging.value.asOf).toBe(AS_OF);
    expect(aging.value.total).toBe(INVOICE_GROSS);
    expect(aging.value.totals.notDue).toBe(INVOICE_GROSS);
    expect(aging.value.rows[0]?.partyId).toBe(customerId);
  });

  it('stays reconciled while a receipt is still unallocated', async () => {
    const created = await createReceipt.execute({
      companyId,
      actorId,
      ip: null,
      customerPartyId: customerId,
      receiptDate: AS_OF,
      method: 'bank',
      amount: '10',
    });
    if (!created.ok) throw new Error(`receipt: ${created.error.code}`);
    receiptId = created.value.id;
    receiptIds.push(receiptId);
    await submitReceipt.execute(companyId, receiptId, actorId, null);
    await approveReceipt.execute(companyId, receiptId, actorId, null);
    const posted = await postReceipt.execute({ companyId, id: receiptId, actorId, ip: null });
    if (!posted.ok) throw new Error(`post receipt: ${posted.error.code}`);

    const report = await runChecks();
    expect(report.status).toBe('passed');
    const ar = report.checks.find((check) => check.key === 'ar_balance');
    expect(ar?.status).toBe('passed');
    expect(ar?.observed).toBe('32.375000');
  });

  it('buckets synthetic open items by their due date', async () => {
    const now = new Date(`${AS_OF}T02:00:00.000Z`);
    const items: [string, string][] = [
      ['2026-12-20', '10'],
      ['2026-12-19', '20'],
      ['2026-11-19', '30'],
      ['2026-10-20', '40'],
      ['2026-09-20', '50'],
    ];
    for (const [dueDate, amount] of items) {
      const item = OpenItem.create({
        id: uuidv7(),
        companyId,
        partyId: agingPartyId,
        type: 'receivable',
        sourceType: 'sales_invoice',
        sourceId: uuidv7(),
        sourceNo: `AG-${dueDate}`,
        docDate: dueDate,
        dueDate,
        currency: 'CNY',
        totalAmount: Money.fromString(amount, 'CNY'),
        actorId,
        now,
      });
      if (!item.ok) throw new Error(item.error.code);
      await unitOfWork.transaction((tx) => openItems.insert(tx, item.value));
    }

    const aging = await getAging.execute(companyId, { type: 'receivable' });
    if (!aging.ok) throw new Error(aging.error.code);
    const detail = aging.value.rows.find((row) => row.partyId === agingPartyId);
    expect(detail?.buckets.notDue).toBe('10.000000');
    expect(detail?.buckets.due1to30).toBe('20.000000');
    expect(detail?.buckets.due31to60).toBe('30.000000');
    expect(detail?.buckets.due61to90).toBe('40.000000');
    expect(detail?.buckets.over90).toBe('50.000000');
    expect(detail?.total).toBe('150.000000');

    // These items have no ledger behind them; keep them out of the later
    // integrity runs.
    await handle.pool.query('delete from open_items where party_id = ?', [agingPartyId]);
  });

  it('detects an open item that no longer agrees with the ledger', async () => {
    await handle.pool.query(
      `update open_items
          set settled_amount = 1.000000,
              remaining_amount = total_amount - 1.000000,
              status = 'partial'
        where id = ?`,
      [salesOpenItemId],
    );
    const broken = await runChecks();
    expect(broken.status).toBe('failed');
    expect(broken.checks.find((check) => check.key === 'ar_balance')?.status).toBe('failed');

    await handle.pool.query(
      `update open_items
          set settled_amount = 0.000000,
              remaining_amount = total_amount,
              status = 'open'
        where id = ?`,
      [salesOpenItemId],
    );
    const restored = await runChecks();
    expect(restored.status).toBe('passed');
  });

  it('detects an orphan journal entry', async () => {
    const [accountRows] = await handle.pool.query<RowDataPacket[]>(
      'select id from accounts where company_id = ? order by code limit 2',
      [companyId],
    );
    const debitAccount = accountRows[0]?.id as string;
    const creditAccount = accountRows[1]?.id as string;
    const entry = JournalEntry.createPosted({
      id: uuidv7(),
      companyId,
      docNo: `ORPH-${short}`,
      entryDate: AS_OF,
      memo: 'Entry whose source document does not exist',
      lines: [
        {
          id: uuidv7(),
          accountId: debitAccount,
          side: 'debit',
          amount: Money.fromString('1', 'CNY'),
        },
        {
          id: uuidv7(),
          accountId: creditAccount,
          side: 'credit',
          amount: Money.fromString('1', 'CNY'),
        },
      ],
      sourceType: 'sales_invoice',
      sourceId: uuidv7(),
      sourceEvent: 'posted',
      actorId,
      now: new Date(`${AS_OF}T02:00:00.000Z`),
    });
    if (!entry.ok) throw new Error(entry.error.code);
    orphanEntryId = entry.value.snapshot.id;
    await unitOfWork.transaction((tx) => journals.insert(tx, entry.value));

    const report = await runChecks();
    expect(report.status).toBe('failed');
    expect(report.checks.find((check) => check.key === 'orphan_entries')?.status).toBe('failed');
  });
});

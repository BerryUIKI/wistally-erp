import type { RowDataPacket } from 'mysql2/promise';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import {
  ApproveDeliveryUseCase,
  ApproveSalesInvoiceUseCase,
  ApproveSalesOrderUseCase,
  CreateDeliveryUseCase,
  CreateSalesInvoiceUseCase,
  CreateSalesOrderUseCase,
  JournalReverser,
  MappingAccountResolver,
  PostDeliveryUseCase,
  PostSalesInvoiceUseCase,
  PostStockMovementUseCase,
  PostingService,
  SubmitDeliveryUseCase,
  SubmitSalesInvoiceUseCase,
  SubmitSalesOrderUseCase,
} from '@wistally/application';
import {
  type DatabaseHandle,
  DrizzleAccountMappingRepository,
  DrizzleAccountRepository,
  DrizzleAuditLogRepository,
  DrizzleCatalogRepository,
  DrizzleCompanyRepository,
  DrizzleDeliveryRepository,
  DrizzleDocumentSequenceRepository,
  DrizzleInventoryRepository,
  DrizzleItemRepository,
  DrizzleJournalEntryRepository,
  DrizzleLedgerRepository,
  DrizzleOpenItemRepository,
  DrizzlePartyRepository,
  DrizzlePeriodRepository,
  DrizzleSalesInvoiceRepository,
  DrizzleSalesOrderRepository,
  DrizzleUnitOfWork,
  DrizzleWarehouseRepository,
  createDatabase,
} from '@wistally/db';
import { Item, Party, Uom } from '@wistally/domain';
import { FixedClock, UuidV7Generator, uuidv7 } from '@wistally/kernel';

const DATABASE_URL = process.env.DATABASE_URL;
const describeIfDatabase = DATABASE_URL ? describe : describe.skip;

const SALES_DATE = '2026-12-17';
const DUE_DATE = '2027-01-16';

describeIfDatabase('sales: invoices and receivables', () => {
  let handle: DatabaseHandle;
  let unitOfWork: DrizzleUnitOfWork;
  let openItems: DrizzleOpenItemRepository;
  let createInvoice: CreateSalesInvoiceUseCase;
  let submitInvoice: SubmitSalesInvoiceUseCase;
  let approveInvoice: ApproveSalesInvoiceUseCase;
  let postInvoice: PostSalesInvoiceUseCase;
  let companyId: string;
  let deliveryId = '';
  let deliveryLineId = '';
  let orderId = '';
  let customerId: string;
  let itemId: string;
  let uomId: string;
  let actorId: string;

  const short = Date.now().toString(36).slice(-5).toUpperCase();
  const invoiceIds: string[] = [];

  beforeAll(async () => {
    handle = createDatabase(DATABASE_URL as string, 4);
    unitOfWork = new DrizzleUnitOfWork(handle.db);

    const orders = new DrizzleSalesOrderRepository();
    const deliveries = new DrizzleDeliveryRepository();
    const invoices = new DrizzleSalesInvoiceRepository();
    openItems = new DrizzleOpenItemRepository();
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
    const clock = new FixedClock(new Date(`${SALES_DATE}T02:00:00.000Z`));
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

    const createOrder = new CreateSalesOrderUseCase(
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
    const submitOrder = new SubmitSalesOrderUseCase(unitOfWork, orders, audit, clock, ids);
    const approveOrder = new ApproveSalesOrderUseCase(
      unitOfWork,
      orders,
      parties,
      openItems,
      companies,
      audit,
      clock,
      ids,
    );
    const createDelivery = new CreateDeliveryUseCase(
      unitOfWork,
      deliveries,
      orders,
      sequences,
      audit,
      clock,
      ids,
    );
    const submitDelivery = new SubmitDeliveryUseCase(unitOfWork, deliveries, audit, clock, ids);
    const approveDelivery = new ApproveDeliveryUseCase(unitOfWork, deliveries, audit, clock, ids);
    const postDelivery = new PostDeliveryUseCase(
      unitOfWork,
      deliveries,
      orders,
      inventory,
      posting,
      reverser,
      companies,
      audit,
      clock,
      ids,
    );
    createInvoice = new CreateSalesInvoiceUseCase(
      unitOfWork,
      invoices,
      deliveries,
      parties,
      sequences,
      audit,
      clock,
      ids,
    );
    submitInvoice = new SubmitSalesInvoiceUseCase(unitOfWork, invoices, audit, clock, ids);
    approveInvoice = new ApproveSalesInvoiceUseCase(unitOfWork, invoices, audit, clock, ids);
    postInvoice = new PostSalesInvoiceUseCase(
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
    const postMovement = new PostStockMovementUseCase(
      unitOfWork,
      inventory,
      warehouses,
      items,
      catalog,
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
      code: `I${short}`,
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
      sku: `IV${short}`,
      name: 'Invoiceable widget',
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

    const customer = Party.create({
      id: uuidv7(),
      companyId,
      code: `IC${short}`,
      name: 'Invoiced customer',
      kind: 'company',
      taxNo: null,
      roles: ['customer'],
      creditLimit: null,
      creditLimitCurrency: 'CNY',
      paymentTermsDays: 30,
      notes: null,
      contacts: [],
      addresses: [],
      actorId,
      now,
    });
    if (!customer.ok) throw new Error('expected the customer to be valid');
    customerId = customer.value.snapshot.id;
    await unitOfWork.transaction((tx) => parties.insert(tx, customer.value));

    const receipt = await postMovement.execute({
      kind: 'receipt',
      companyId,
      actorId,
      ip: null,
      warehouseId,
      itemId,
      quantity: '10',
      unitCost: '10',
      movementDate: SALES_DATE,
      reason: 'Opening stock for the invoice test',
    });
    if (!receipt.ok) throw new Error(`expected stock in: ${receipt.error.code}`);

    const order = await createOrder.execute({
      companyId,
      actorId,
      ip: null,
      customerPartyId: customerId,
      warehouseId,
      orderDate: SALES_DATE,
      lines: [{ itemId, quantity: '10', unitPrice: '12.5', taxRate: '0.13' }],
    });
    if (!order.ok) throw new Error(order.error.code);
    orderId = order.value.id;
    await submitOrder.execute(companyId, orderId, actorId, null);
    const approvedOrder = await approveOrder.execute(companyId, orderId, actorId, null);
    if (!approvedOrder.ok) throw new Error(approvedOrder.error.code);

    const delivery = await createDelivery.execute({
      companyId,
      actorId,
      ip: null,
      salesOrderId: orderId,
      deliveryDate: SALES_DATE,
      lines: [{ salesOrderLineId: approvedOrder.value.lines[0]?.id ?? '', quantity: '10' }],
    });
    if (!delivery.ok) throw new Error(delivery.error.code);
    deliveryId = delivery.value.id;
    await submitDelivery.execute(companyId, deliveryId, actorId, null);
    await approveDelivery.execute(companyId, deliveryId, actorId, null);
    const posted = await postDelivery.execute({
      companyId,
      id: deliveryId,
      actorId,
      ip: null,
    });
    if (!posted.ok) throw new Error(posted.error.code);
    deliveryLineId = posted.value.lines[0]?.id ?? '';
  });

  afterAll(async () => {
    if (actorId) {
      const docs = invoiceIds.filter((id) => id.length > 0);
      if (docs.length > 0) {
        const [journals] = await handle.pool.query<RowDataPacket[]>(
          "select id from journal_entries where source_type = 'sales_invoice' and source_id in (?)",
          [docs],
        );
        const journalIds = journals.map((row) => row.id as string);
        if (journalIds.length > 0) {
          await handle.pool.query('delete from ledger_entries where journal_entry_id in (?)', [
            journalIds,
          ]);
          await handle.pool.query('delete from journal_entries where id in (?)', [journalIds]);
        }
        await handle.pool.query('delete from open_items where party_id = ?', [customerId]);
        await handle.pool.query('delete from sales_invoice_lines where sales_invoice_id in (?)', [
          docs,
        ]);
        await handle.pool.query('delete from sales_invoices where id in (?)', [docs]);
      }
      if (deliveryId) {
        await handle.pool.query('delete from delivery_lines where delivery_id = ?', [deliveryId]);
        await handle.pool.query('delete from deliveries where id = ?', [deliveryId]);
      }
      if (orderId) {
        await handle.pool.query('delete from sales_order_lines where sales_order_id = ?', [
          orderId,
        ]);
        await handle.pool.query('delete from sales_orders where id = ?', [orderId]);
      }
      await handle.pool.query('delete from stock_transactions where item_id = ?', [itemId]);
      await handle.pool.query('delete from inventory_balances where item_id = ?', [itemId]);
      await handle.pool.query('delete from audit_logs where actor_id = ?', [actorId]);
      await handle.pool.query('delete from items where id = ?', [itemId]);
      await handle.pool.query('delete from uoms where id = ?', [uomId]);
      await handle.pool.query('delete from parties where id = ?', [customerId]);
    }
    await handle.pool.end();
  });

  it('invoices part of a delivery: revenue, output tax and the receivable', async () => {
    const created = await createInvoice.execute({
      companyId,
      actorId,
      ip: null,
      deliveryId,
      invoiceDate: SALES_DATE,
      lines: [{ deliveryLineId, quantity: '6', unitPrice: '12.5', taxRate: '0.13' }],
    });
    if (!created.ok) throw new Error(`expected the invoice: ${created.error.code}`);
    const invoice = created.value;
    invoiceIds.push(invoice.id);
    expect(invoice.docNo).toMatch(/^SI-/);
    expect(invoice.netAmount).toBe('75.000000');
    expect(invoice.taxAmount).toBe('9.750000');
    expect(invoice.grossAmount).toBe('84.750000');
    expect(invoice.dueDate).toBe(DUE_DATE);

    await submitInvoice.execute(companyId, invoice.id, actorId, null);
    await approveInvoice.execute(companyId, invoice.id, actorId, null);
    const posted = await postInvoice.execute({
      companyId,
      id: invoice.id,
      actorId,
      ip: null,
    });
    if (!posted.ok) throw new Error(`expected the invoice to post: ${posted.error.code}`);
    expect(posted.value.status).toBe('posted');

    const [lineRows] = await handle.pool.query<RowDataPacket[]>(
      'select invoiced_qty from delivery_lines where delivery_id = ?',
      [deliveryId],
    );
    expect(String(lineRows[0]?.invoiced_qty)).toBe('6.000000');

    const [itemRows] = await handle.pool.query<RowDataPacket[]>(
      `select type, source_type, total_amount, remaining_amount, status, due_date
         from open_items where party_id = ?`,
      [customerId],
    );
    expect(itemRows).toHaveLength(1);
    expect(String(itemRows[0]?.type)).toBe('receivable');
    expect(String(itemRows[0]?.source_type)).toBe('sales_invoice');
    expect(String(itemRows[0]?.total_amount)).toBe('84.750000');
    expect(String(itemRows[0]?.remaining_amount)).toBe('84.750000');
    expect(String(itemRows[0]?.status)).toBe('open');
    expect(String(itemRows[0]?.due_date)).toBe(DUE_DATE);

    const [journalRows] = await handle.pool.query<RowDataPacket[]>(
      "select id from journal_entries where source_type = 'sales_invoice' and source_id = ?",
      [invoice.id],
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
    expect(String(byCode.get('1122')?.debit)).toBe('84.750000');
    expect(String(byCode.get('5001')?.credit)).toBe('75.000000');
    expect(String(byCode.get('222102')?.credit)).toBe('9.750000');
  });

  it('refuses to invoice more than the delivery has left', async () => {
    const created = await createInvoice.execute({
      companyId,
      actorId,
      ip: null,
      deliveryId,
      invoiceDate: SALES_DATE,
      lines: [{ deliveryLineId, quantity: '5', unitPrice: '12.5', taxRate: '0.13' }],
    });
    expect(created.ok).toBe(false);
    if (created.ok) return;
    expect(created.error.code).toBe('SALES.OVER_INVOICE');
  });

  it('invoices the rest and the receivable the credit check reads is real', async () => {
    const created = await createInvoice.execute({
      companyId,
      actorId,
      ip: null,
      deliveryId,
      invoiceDate: SALES_DATE,
      lines: [{ deliveryLineId, quantity: '4', unitPrice: '12.5', taxRate: '0.13' }],
    });
    if (!created.ok) throw new Error(`expected the second invoice: ${created.error.code}`);
    invoiceIds.push(created.value.id);
    expect(created.value.grossAmount).toBe('56.500000');

    await submitInvoice.execute(companyId, created.value.id, actorId, null);
    await approveInvoice.execute(companyId, created.value.id, actorId, null);
    const posted = await postInvoice.execute({
      companyId,
      id: created.value.id,
      actorId,
      ip: null,
    });
    if (!posted.ok) throw new Error(`expected the second invoice to post: ${posted.error.code}`);

    const [lineRows] = await handle.pool.query<RowDataPacket[]>(
      'select invoiced_qty from delivery_lines where delivery_id = ?',
      [deliveryId],
    );
    expect(String(lineRows[0]?.invoiced_qty)).toBe('10.000000');

    const outstanding = await unitOfWork.transaction((tx) =>
      openItems.sumOutstanding(tx, companyId, customerId, 'receivable', 'CNY'),
    );
    expect(outstanding.toStorageString()).toBe('141.250000');
  });
});

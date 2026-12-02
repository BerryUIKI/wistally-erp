import type { RowDataPacket } from 'mysql2/promise';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import {
  ApproveDeliveryUseCase,
  ApproveSalesInvoiceUseCase,
  ApproveSalesOrderUseCase,
  ApproveSalesReturnUseCase,
  CreateDeliveryUseCase,
  CreateSalesInvoiceUseCase,
  CreateSalesOrderUseCase,
  CreateSalesReturnUseCase,
  JournalReverser,
  MappingAccountResolver,
  PostDeliveryUseCase,
  PostSalesInvoiceUseCase,
  PostSalesReturnUseCase,
  PostStockMovementUseCase,
  PostingService,
  SubmitDeliveryUseCase,
  SubmitSalesInvoiceUseCase,
  SubmitSalesOrderUseCase,
  SubmitSalesReturnUseCase,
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
  DrizzleSalesReturnRepository,
  DrizzleUnitOfWork,
  DrizzleWarehouseRepository,
  createDatabase,
} from '@wistally/db';
import { Item, Party, Uom } from '@wistally/domain';
import { FixedClock, UuidV7Generator, uuidv7 } from '@wistally/kernel';

const DATABASE_URL = process.env.DATABASE_URL;
const describeIfDatabase = DATABASE_URL ? describe : describe.skip;

const SALES_DATE = '2026-12-18';

describeIfDatabase('sales: returns', () => {
  let handle: DatabaseHandle;
  let unitOfWork: DrizzleUnitOfWork;
  let createOrder: CreateSalesOrderUseCase;
  let submitOrder: SubmitSalesOrderUseCase;
  let approveOrder: ApproveSalesOrderUseCase;
  let createDelivery: CreateDeliveryUseCase;
  let submitDelivery: SubmitDeliveryUseCase;
  let approveDelivery: ApproveDeliveryUseCase;
  let postDelivery: PostDeliveryUseCase;
  let createInvoice: CreateSalesInvoiceUseCase;
  let submitInvoice: SubmitSalesInvoiceUseCase;
  let approveInvoice: ApproveSalesInvoiceUseCase;
  let postInvoice: PostSalesInvoiceUseCase;
  let createReturn: CreateSalesReturnUseCase;
  let submitReturn: SubmitSalesReturnUseCase;
  let approveReturn: ApproveSalesReturnUseCase;
  let postReturn: PostSalesReturnUseCase;
  let companyId: string;
  let warehouseId: string;
  let customerId: string;
  let itemId: string;
  let uomId: string;
  let actorId: string;
  let deliveryId = '';
  let deliveryLineId = '';

  const short = Date.now().toString(36).slice(-5).toUpperCase();
  const deliveryIds: string[] = [];
  const invoiceIds: string[] = [];
  const returnIds: string[] = [];

  beforeAll(async () => {
    handle = createDatabase(DATABASE_URL as string, 4);
    unitOfWork = new DrizzleUnitOfWork(handle.db);

    const orders = new DrizzleSalesOrderRepository();
    const deliveries = new DrizzleDeliveryRepository();
    const invoices = new DrizzleSalesInvoiceRepository();
    const returns = new DrizzleSalesReturnRepository();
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

    createOrder = new CreateSalesOrderUseCase(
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
    submitOrder = new SubmitSalesOrderUseCase(unitOfWork, orders, audit, clock, ids);
    approveOrder = new ApproveSalesOrderUseCase(
      unitOfWork,
      orders,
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
      orders,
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
    createReturn = new CreateSalesReturnUseCase(
      unitOfWork,
      returns,
      deliveries,
      sequences,
      audit,
      clock,
      ids,
    );
    submitReturn = new SubmitSalesReturnUseCase(unitOfWork, returns, audit, clock, ids);
    approveReturn = new ApproveSalesReturnUseCase(unitOfWork, returns, audit, clock, ids);
    postReturn = new PostSalesReturnUseCase(
      unitOfWork,
      returns,
      deliveries,
      inventory,
      posting,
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
    warehouseId = (warehouseRows[0]?.id as string | undefined) ?? '';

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
      sku: `SR${short}`,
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

    const customer = Party.create({
      id: uuidv7(),
      companyId,
      code: `RC${short}`,
      name: 'Returning customer',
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
      reason: 'Opening stock for the sales return test',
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
    await submitOrder.execute(companyId, order.value.id, actorId, null);
    const approvedOrder = await approveOrder.execute(companyId, order.value.id, actorId, null);
    if (!approvedOrder.ok) throw new Error(approvedOrder.error.code);

    const delivery = await createDelivery.execute({
      companyId,
      actorId,
      ip: null,
      salesOrderId: order.value.id,
      deliveryDate: SALES_DATE,
      lines: [{ salesOrderLineId: approvedOrder.value.lines[0]?.id ?? '', quantity: '6' }],
    });
    if (!delivery.ok) throw new Error(delivery.error.code);
    deliveryId = delivery.value.id;
    deliveryIds.push(deliveryId);
    await submitDelivery.execute(companyId, deliveryId, actorId, null);
    await approveDelivery.execute(companyId, deliveryId, actorId, null);
    const postedDelivery = await postDelivery.execute({
      companyId,
      id: deliveryId,
      actorId,
      ip: null,
    });
    if (!postedDelivery.ok) throw new Error(postedDelivery.error.code);
    deliveryLineId = postedDelivery.value.lines[0]?.id ?? '';

    const invoice = await createInvoice.execute({
      companyId,
      actorId,
      ip: null,
      deliveryId,
      invoiceDate: SALES_DATE,
      lines: [{ deliveryLineId, quantity: '6', unitPrice: '12.5', taxRate: '0.13' }],
    });
    if (!invoice.ok) throw new Error(invoice.error.code);
    invoiceIds.push(invoice.value.id);
    await submitInvoice.execute(companyId, invoice.value.id, actorId, null);
    await approveInvoice.execute(companyId, invoice.value.id, actorId, null);
    const postedInvoice = await postInvoice.execute({
      companyId,
      id: invoice.value.id,
      actorId,
      ip: null,
    });
    if (!postedInvoice.ok) throw new Error(postedInvoice.error.code);
  });

  afterAll(async () => {
    if (actorId) {
      const docs = [...deliveryIds, ...invoiceIds, ...returnIds].filter((id) => id.length > 0);
      if (docs.length > 0) {
        const [journals] = await handle.pool.query<RowDataPacket[]>(
          "select id from journal_entries where source_type in ('delivery','sales_invoice','sales_return') and source_id in (?)",
          [docs],
        );
        const journalIds = journals.map((row) => row.id as string);
        if (journalIds.length > 0) {
          await handle.pool.query('delete from ledger_entries where journal_entry_id in (?)', [
            journalIds,
          ]);
          await handle.pool.query('delete from journal_entries where id in (?)', [journalIds]);
        }
      }
      await handle.pool.query('delete from open_items where party_id = ?', [customerId]);
      if (returnIds.length > 0) {
        await handle.pool.query('delete from sales_return_lines where sales_return_id in (?)', [
          returnIds,
        ]);
        await handle.pool.query('delete from sales_returns where id in (?)', [returnIds]);
      }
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
      await handle.pool.query(
        'delete from sales_order_lines where sales_order_id in (select id from sales_orders where customer_party_id = ?)',
        [customerId],
      );
      await handle.pool.query('delete from sales_orders where customer_party_id = ?', [customerId]);
      await handle.pool.query('delete from stock_transactions where item_id = ?', [itemId]);
      await handle.pool.query('delete from inventory_balances where item_id = ?', [itemId]);
      await handle.pool.query('delete from audit_logs where actor_id = ?', [actorId]);
      await handle.pool.query('delete from items where id = ?', [itemId]);
      await handle.pool.query('delete from uoms where id = ?', [uomId]);
      await handle.pool.query('delete from parties where id = ?', [customerId]);
    }
    await handle.pool.end();
  });

  it('returns part of an invoice: stock back at cost, revenue and output tax reversed', async () => {
    const created = await createReturn.execute({
      companyId,
      actorId,
      ip: null,
      deliveryId,
      returnDate: SALES_DATE,
      lines: [{ deliveryLineId, quantity: '2' }],
    });
    if (!created.ok) throw new Error(`expected the return: ${created.error.code}`);
    const draft = created.value;
    returnIds.push(draft.id);
    expect(draft.docNo).toMatch(/^SR-/);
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
    expect(String(balanceRows[0]?.qty)).toBe('6.000000');
    expect(String(balanceRows[0]?.total_value)).toBe('60.000000');

    const [movementRows] = await handle.pool.query<RowDataPacket[]>(
      "select qty_delta, unit_cost, amount_delta from stock_transactions where item_id = ? and source_type = 'sales_return'",
      [itemId],
    );
    expect(movementRows).toHaveLength(1);
    expect(String(movementRows[0]?.qty_delta)).toBe('2.000000');
    expect(String(movementRows[0]?.unit_cost)).toBe('10.000000');
    expect(String(movementRows[0]?.amount_delta)).toBe('20.000000');

    const [lineRows] = await handle.pool.query<RowDataPacket[]>(
      'select invoiced_qty, returned_qty from delivery_lines where delivery_id = ?',
      [deliveryId],
    );
    expect(String(lineRows[0]?.returned_qty)).toBe('2.000000');
    expect(String(lineRows[0]?.invoiced_qty)).toBe('6.000000');

    const [journalRows] = await handle.pool.query<RowDataPacket[]>(
      "select id from journal_entries where source_type = 'sales_return' and source_id = ?",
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
    expect(String(byCode.get('5001')?.debit)).toBe('-25.000000');
    expect(String(byCode.get('222102')?.debit)).toBe('-3.250000');
    expect(String(byCode.get('1122')?.credit)).toBe('-28.250000');
    expect(String(byCode.get('1405')?.debit)).toBe('20.000000');
    expect(String(byCode.get('5401')?.credit)).toBe('20.000000');

    // The invoice's receivable is untouched: credit notes arrive with M5.
    const [openRows] = await handle.pool.query<RowDataPacket[]>(
      "select remaining_amount from open_items where party_id = ? and source_type = 'sales_invoice'",
      [customerId],
    );
    expect(String(openRows[0]?.remaining_amount)).toBe('84.750000');
  });

  it('lets a second return take the rest of the invoice', async () => {
    const created = await createReturn.execute({
      companyId,
      actorId,
      ip: null,
      deliveryId,
      returnDate: SALES_DATE,
      lines: [{ deliveryLineId, quantity: '4' }],
    });
    if (!created.ok) throw new Error(`expected the return: ${created.error.code}`);
    returnIds.push(created.value.id);
    expect(created.value.grossAmount).toBe('56.500000');

    await submitReturn.execute(companyId, created.value.id, actorId, null);
    await approveReturn.execute(companyId, created.value.id, actorId, null);
    const posted = await postReturn.execute({
      companyId,
      id: created.value.id,
      actorId,
      ip: null,
    });
    if (!posted.ok) throw new Error(`expected the return to post: ${posted.error.code}`);

    const [balanceRows] = await handle.pool.query<RowDataPacket[]>(
      'select qty, total_value from inventory_balances where item_id = ?',
      [itemId],
    );
    expect(String(balanceRows[0]?.qty)).toBe('10.000000');
    expect(String(balanceRows[0]?.total_value)).toBe('100.000000');

    const [lineRows] = await handle.pool.query<RowDataPacket[]>(
      'select returned_qty from delivery_lines where delivery_id = ?',
      [deliveryId],
    );
    expect(String(lineRows[0]?.returned_qty)).toBe('6.000000');
  });

  it('refuses to return more than the invoice still covers', async () => {
    const created = await createReturn.execute({
      companyId,
      actorId,
      ip: null,
      deliveryId,
      returnDate: SALES_DATE,
      lines: [{ deliveryLineId, quantity: '1' }],
    });
    expect(created.ok).toBe(false);
    if (created.ok) return;
    expect(created.error.code).toBe('SALES.OVER_RETURN');
  });

  it('refuses to return goods that were never invoiced', async () => {
    const order = await createOrder.execute({
      companyId,
      actorId,
      ip: null,
      customerPartyId: customerId,
      warehouseId,
      orderDate: SALES_DATE,
      lines: [{ itemId, quantity: '2', unitPrice: '10', taxRate: '0.13' }],
    });
    if (!order.ok) throw new Error(order.error.code);
    await submitOrder.execute(companyId, order.value.id, actorId, null);
    const approvedOrder = await approveOrder.execute(companyId, order.value.id, actorId, null);
    if (!approvedOrder.ok) throw new Error(approvedOrder.error.code);

    const delivery = await createDelivery.execute({
      companyId,
      actorId,
      ip: null,
      salesOrderId: order.value.id,
      deliveryDate: SALES_DATE,
      lines: [{ salesOrderLineId: approvedOrder.value.lines[0]?.id ?? '', quantity: '2' }],
    });
    if (!delivery.ok) throw new Error(delivery.error.code);
    deliveryIds.push(delivery.value.id);
    await submitDelivery.execute(companyId, delivery.value.id, actorId, null);
    await approveDelivery.execute(companyId, delivery.value.id, actorId, null);
    const posted = await postDelivery.execute({
      companyId,
      id: delivery.value.id,
      actorId,
      ip: null,
    });
    if (!posted.ok) throw new Error(posted.error.code);

    const created = await createReturn.execute({
      companyId,
      actorId,
      ip: null,
      deliveryId: delivery.value.id,
      returnDate: SALES_DATE,
      lines: [{ deliveryLineId: posted.value.lines[0]?.id ?? '', quantity: '1' }],
    });
    expect(created.ok).toBe(false);
    if (created.ok) return;
    expect(created.error.code).toBe('SALES.OVER_RETURN');
  });
});

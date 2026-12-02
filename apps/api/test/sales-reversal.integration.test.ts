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
  ReverseDeliveryUseCase,
  ReverseSalesInvoiceUseCase,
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

const SALES_DATE = '2026-12-19';

describeIfDatabase('sales: document reversal', () => {
  let handle: DatabaseHandle;
  let unitOfWork: DrizzleUnitOfWork;
  let createOrder: CreateSalesOrderUseCase;
  let submitOrder: SubmitSalesOrderUseCase;
  let approveOrder: ApproveSalesOrderUseCase;
  let createDelivery: CreateDeliveryUseCase;
  let submitDelivery: SubmitDeliveryUseCase;
  let approveDelivery: ApproveDeliveryUseCase;
  let postDelivery: PostDeliveryUseCase;
  let reverseDelivery: ReverseDeliveryUseCase;
  let createInvoice: CreateSalesInvoiceUseCase;
  let submitInvoice: SubmitSalesInvoiceUseCase;
  let approveInvoice: ApproveSalesInvoiceUseCase;
  let postInvoice: PostSalesInvoiceUseCase;
  let reverseInvoice: ReverseSalesInvoiceUseCase;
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
  let invoiceId = '';
  let invoiceLineId = '';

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
    reverseDelivery = new ReverseDeliveryUseCase(
      unitOfWork,
      deliveries,
      companies,
      sequences,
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
    reverseInvoice = new ReverseSalesInvoiceUseCase(
      unitOfWork,
      invoices,
      deliveries,
      openItems,
      companies,
      sequences,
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

    const customer = Party.create({
      id: uuidv7(),
      companyId,
      code: `VC${short}`,
      name: 'Reversal customer',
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
      reason: 'Opening stock for the sales reversal test',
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
    invoiceLineId = postedInvoice.value.lines[0]?.id ?? '';
  });

  afterAll(async () => {
    if (actorId) {
      const docs = [...deliveryIds, ...invoiceIds, ...returnIds].filter((id) => id.length > 0);
      if (docs.length > 0) {
        const [ownRows] = await handle.pool.query<RowDataPacket[]>(
          "select id from journal_entries where source_type in ('delivery','sales_invoice','sales_return') and source_id in (?)",
          [docs],
        );
        const originalEntries = ownRows.map((row) => row.id as string);
        let reversalEntries: string[] = [];
        if (originalEntries.length > 0) {
          const [reversalRows] = await handle.pool.query<RowDataPacket[]>(
            "select id from journal_entries where source_type = 'journal_reversal' and source_id in (?)",
            [originalEntries],
          );
          reversalEntries = reversalRows.map((row) => row.id as string);
        }
        const all = [...originalEntries, ...reversalEntries];
        if (all.length > 0) {
          await handle.pool.query('delete from ledger_entries where journal_entry_id in (?)', [
            all,
          ]);
        }
        if (reversalEntries.length > 0) {
          await handle.pool.query('delete from journal_entries where id in (?)', [reversalEntries]);
        }
        if (originalEntries.length > 0) {
          await handle.pool.query('delete from journal_entries where id in (?)', [originalEntries]);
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

  it('refuses to reverse a delivery whose goods are still invoiced', async () => {
    const opened = await reverseDelivery.execute({
      companyId,
      id: deliveryId,
      actorId,
      ip: null,
      reason: 'Wrong delivery',
    });
    expect(opened.ok).toBe(false);
    if (opened.ok) return;
    expect(opened.error.code).toBe('SALES.DELIVERY_INVOICED');
  });

  it('reverses the invoice: entry reversed, receivable removed, quantity released', async () => {
    const opened = await reverseInvoice.execute({
      companyId,
      id: invoiceId,
      actorId,
      ip: null,
      reason: 'Wrong invoice',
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

    const [openRows] = await handle.pool.query<RowDataPacket[]>(
      'select id from open_items where source_type = ? and source_id = ?',
      ['sales_invoice', invoiceId],
    );
    expect(openRows).toHaveLength(0);

    const [deliveryLines] = await handle.pool.query<RowDataPacket[]>(
      'select invoiced_qty from delivery_lines where id = ?',
      [deliveryLineId],
    );
    expect(String(deliveryLines[0]?.invoiced_qty)).toBe('0.000000');

    const [originalRows] = await handle.pool.query<RowDataPacket[]>(
      'select status from sales_invoices where id = ?',
      [invoiceId],
    );
    expect(String(originalRows[0]?.status)).toBe('reversed');

    const [entries] = await handle.pool.query<RowDataPacket[]>(
      "select id, status from journal_entries where source_type = 'sales_invoice' and source_id = ?",
      [invoiceId],
    );
    expect(entries).toHaveLength(1);
    expect(String(entries[0]?.status)).toBe('reversed');
    const [reversals] = await handle.pool.query<RowDataPacket[]>(
      "select id from journal_entries where source_type = 'journal_reversal' and source_id = ?",
      [entries[0]?.id],
    );
    expect(reversals).toHaveLength(1);
    const [lines] = await handle.pool.query<RowDataPacket[]>(
      `select a.code, sum(le.debit_amount) as debit, sum(le.credit_amount) as credit
         from ledger_entries le
         join accounts a on a.id = le.account_id
        where le.journal_entry_id = ?
        group by a.code
        order by a.code`,
      [reversals[0]?.id],
    );
    const byCode = new Map(lines.map((row) => [String(row.code), row]));
    expect(String(byCode.get('1122')?.debit)).toBe('-84.750000');
    expect(String(byCode.get('5001')?.credit)).toBe('-75.000000');
    expect(String(byCode.get('222102')?.credit)).toBe('-9.750000');
  });

  it('reverses the delivery: stock back at the original cost, order released', async () => {
    const opened = await reverseDelivery.execute({
      companyId,
      id: deliveryId,
      actorId,
      ip: null,
      reason: 'Wrong delivery',
    });
    if (!opened.ok) throw new Error(`expected the reversal draft: ${opened.error.code}`);
    const reversalDeliveryId = opened.value.id;
    deliveryIds.push(reversalDeliveryId);

    await submitDelivery.execute(companyId, reversalDeliveryId, actorId, null);
    await approveDelivery.execute(companyId, reversalDeliveryId, actorId, null);
    const posted = await postDelivery.execute({
      companyId,
      id: reversalDeliveryId,
      actorId,
      ip: null,
    });
    if (!posted.ok) throw new Error(`expected the reversal to post: ${posted.error.code}`);
    expect(posted.value.status).toBe('posted');

    const [balanceRows] = await handle.pool.query<RowDataPacket[]>(
      'select qty, total_value from inventory_balances where item_id = ?',
      [itemId],
    );
    expect(String(balanceRows[0]?.qty)).toBe('10.000000');
    expect(String(balanceRows[0]?.total_value)).toBe('100.000000');

    const [movementRows] = await handle.pool.query<RowDataPacket[]>(
      "select qty_delta, unit_cost, amount_delta from stock_transactions where source_type = 'sales_shipment' and source_id = ?",
      [reversalDeliveryId],
    );
    expect(movementRows).toHaveLength(1);
    expect(String(movementRows[0]?.qty_delta)).toBe('6.000000');
    // The historical cost, not the average.
    expect(String(movementRows[0]?.unit_cost)).toBe('10.000000');
    expect(String(movementRows[0]?.amount_delta)).toBe('60.000000');

    const [orderLines] = await handle.pool.query<RowDataPacket[]>(
      'select delivered_qty from sales_order_lines where company_id = ? and item_id = ?',
      [companyId, itemId],
    );
    expect(String(orderLines[0]?.delivered_qty)).toBe('0.000000');

    const [originalRows] = await handle.pool.query<RowDataPacket[]>(
      'select status from deliveries where id = ?',
      [deliveryId],
    );
    expect(String(originalRows[0]?.status)).toBe('reversed');

    const [entries] = await handle.pool.query<RowDataPacket[]>(
      "select status from journal_entries where source_type = 'delivery' and source_id = ?",
      [deliveryId],
    );
    expect(String(entries[0]?.status)).toBe('reversed');
  });

  it('refuses to reverse a posted reversal document', async () => {
    const reversalDeliveryId = deliveryIds[1];
    if (!reversalDeliveryId) throw new Error('the reversal delivery is missing');
    const again = await reverseDelivery.execute({
      companyId,
      id: reversalDeliveryId,
      actorId,
      ip: null,
    });
    expect(again.ok).toBe(false);
    if (again.ok) return;
    expect(again.error.code).toBe('SALES.REVERSAL_OF_REVERSAL');
  });

  it('refuses to reverse an invoice whose delivery has returns', async () => {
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
    const secondDeliveryId = delivery.value.id;
    deliveryIds.push(secondDeliveryId);
    await submitDelivery.execute(companyId, secondDeliveryId, actorId, null);
    await approveDelivery.execute(companyId, secondDeliveryId, actorId, null);
    const postedDelivery = await postDelivery.execute({
      companyId,
      id: secondDeliveryId,
      actorId,
      ip: null,
    });
    if (!postedDelivery.ok) throw new Error(postedDelivery.error.code);
    const secondLineId = postedDelivery.value.lines[0]?.id ?? '';

    const invoice = await createInvoice.execute({
      companyId,
      actorId,
      ip: null,
      deliveryId: secondDeliveryId,
      invoiceDate: SALES_DATE,
      lines: [{ deliveryLineId: secondLineId, quantity: '2', unitPrice: '10', taxRate: '0.13' }],
    });
    if (!invoice.ok) throw new Error(invoice.error.code);
    const secondInvoiceId = invoice.value.id;
    invoiceIds.push(secondInvoiceId);
    await submitInvoice.execute(companyId, secondInvoiceId, actorId, null);
    await approveInvoice.execute(companyId, secondInvoiceId, actorId, null);
    const postedInvoice = await postInvoice.execute({
      companyId,
      id: secondInvoiceId,
      actorId,
      ip: null,
    });
    if (!postedInvoice.ok) throw new Error(postedInvoice.error.code);

    const salesReturn = await createReturn.execute({
      companyId,
      actorId,
      ip: null,
      deliveryId: secondDeliveryId,
      returnDate: SALES_DATE,
      lines: [{ deliveryLineId: secondLineId, quantity: '2' }],
    });
    if (!salesReturn.ok) throw new Error(salesReturn.error.code);
    returnIds.push(salesReturn.value.id);
    await submitReturn.execute(companyId, salesReturn.value.id, actorId, null);
    await approveReturn.execute(companyId, salesReturn.value.id, actorId, null);
    const postedReturn = await postReturn.execute({
      companyId,
      id: salesReturn.value.id,
      actorId,
      ip: null,
    });
    if (!postedReturn.ok) throw new Error(postedReturn.error.code);

    const opened = await reverseInvoice.execute({
      companyId,
      id: secondInvoiceId,
      actorId,
      ip: null,
    });
    expect(opened.ok).toBe(false);
    if (opened.ok) return;
    expect(opened.error.code).toBe('SALES.INVOICE_RETURNED');
  });
});

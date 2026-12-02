import type { RowDataPacket } from 'mysql2/promise';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import {
  ApproveDeliveryUseCase,
  ApproveSalesOrderUseCase,
  CreateDeliveryUseCase,
  CreateSalesOrderUseCase,
  JournalReverser,
  MappingAccountResolver,
  PostDeliveryUseCase,
  PostStockMovementUseCase,
  PostingService,
  SubmitDeliveryUseCase,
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
  DrizzleSalesOrderRepository,
  DrizzleUnitOfWork,
  DrizzleWarehouseRepository,
  createDatabase,
} from '@wistally/db';
import { Item, Party, Uom } from '@wistally/domain';
import { FixedClock, UuidV7Generator, uuidv7 } from '@wistally/kernel';

const DATABASE_URL = process.env.DATABASE_URL;
const describeIfDatabase = DATABASE_URL ? describe : describe.skip;

const SALES_DATE = '2026-12-16';

describeIfDatabase('sales: orders and deliveries', () => {
  let handle: DatabaseHandle;
  let unitOfWork: DrizzleUnitOfWork;
  let createOrder: CreateSalesOrderUseCase;
  let submitOrder: SubmitSalesOrderUseCase;
  let approveOrder: ApproveSalesOrderUseCase;
  let createDelivery: CreateDeliveryUseCase;
  let submitDelivery: SubmitDeliveryUseCase;
  let approveDelivery: ApproveDeliveryUseCase;
  let postDelivery: PostDeliveryUseCase;
  let companyId: string;
  let warehouseId: string;
  let customerId: string;
  let itemId: string;
  let uomId: string;
  let actorId: string;
  let postedOrderId = '';
  let postedDeliveryId = '';
  const deliveryIds: string[] = [];

  const short = Date.now().toString(36).slice(-5).toUpperCase();

  beforeAll(async () => {
    handle = createDatabase(DATABASE_URL as string, 4);
    unitOfWork = new DrizzleUnitOfWork(handle.db);

    const orders = new DrizzleSalesOrderRepository();
    const deliveries = new DrizzleDeliveryRepository();
    const parties = new DrizzlePartyRepository();
    const warehouses = new DrizzleWarehouseRepository();
    const items = new DrizzleItemRepository();
    const catalog = new DrizzleCatalogRepository();
    const companies = new DrizzleCompanyRepository();
    const sequences = new DrizzleDocumentSequenceRepository();
    const audit = new DrizzleAuditLogRepository();
    const inventory = new DrizzleInventoryRepository();
    const openItems = new DrizzleOpenItemRepository();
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
      code: `S${short}`,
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
      sku: `SL${short}`,
      name: 'Shippable widget',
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
      code: `SC${short}`,
      name: 'Sales customer',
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
      reason: 'Opening stock for the sales test',
    });
    if (!receipt.ok) throw new Error(`expected stock in: ${receipt.error.code}`);
  });

  afterAll(async () => {
    if (actorId) {
      const docs = deliveryIds.filter((id) => id.length > 0);
      if (docs.length > 0) {
        const [journals] = await handle.pool.query<RowDataPacket[]>(
          "select id from journal_entries where source_type = 'delivery' and source_id in (?)",
          [docs],
        );
        const journalIds = journals.map((row) => row.id as string);
        if (journalIds.length > 0) {
          await handle.pool.query('delete from ledger_entries where journal_entry_id in (?)', [
            journalIds,
          ]);
          await handle.pool.query('delete from journal_entries where id in (?)', [journalIds]);
        }
        await handle.pool.query('delete from delivery_lines where delivery_id in (?)', [docs]);
        await handle.pool.query('delete from deliveries where id in (?)', [docs]);
      }
      await handle.pool.query(
        'delete from sales_order_lines where company_id = ? and sales_order_id in (select id from sales_orders where customer_party_id = ?)',
        [companyId, customerId],
      );
      await handle.pool.query('delete from sales_orders where customer_party_id = ?', [customerId]);
      await handle.pool.query('delete from stock_transactions where item_id = ?', [itemId]);
      await handle.pool.query('delete from inventory_balances where item_id = ?', [itemId]);
      await handle.pool.query('delete from audit_logs where actor_id = ?', [actorId]);
      await handle.pool.query('delete from items where id = ?', [itemId]);
      await handle.pool.query('delete from uoms where id = ?', [uomId]);
      await handle.pool.query('delete from parties where id = ?', [customerId]);
      await handle.pool.query("update companies set credit_check_mode = 'warn' where id = ?", [
        companyId,
      ]);
    }
    await handle.pool.end();
  });

  it('delivers against an approved order: stock out at the average, cost of sales booked', async () => {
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
    expect(order.value.grossAmount).toBe('141.250000');
    postedOrderId = order.value.id;

    await submitOrder.execute(companyId, postedOrderId, actorId, null);
    const approved = await approveOrder.execute(companyId, postedOrderId, actorId, null);
    if (!approved.ok) throw new Error(approved.error.code);
    expect(approved.value.creditWarning).toBeNull();

    const orderLineId = approved.value.lines[0]?.id ?? '';
    const created = await createDelivery.execute({
      companyId,
      actorId,
      ip: null,
      salesOrderId: postedOrderId,
      deliveryDate: SALES_DATE,
      lines: [{ salesOrderLineId: orderLineId, quantity: '6' }],
    });
    if (!created.ok) throw new Error(`expected the delivery: ${created.error.code}`);
    postedDeliveryId = created.value.id;
    deliveryIds.push(postedDeliveryId);
    expect(created.value.docNo).toMatch(/^DN-/);
    expect(created.value.netAmount).toBe('75.000000');
    expect(created.value.taxAmount).toBe('9.750000');
    expect(created.value.grossAmount).toBe('84.750000');
    expect(created.value.costAmount).toBeNull();

    await submitDelivery.execute(companyId, postedDeliveryId, actorId, null);
    await approveDelivery.execute(companyId, postedDeliveryId, actorId, null);
    const posted = await postDelivery.execute({
      companyId,
      id: postedDeliveryId,
      actorId,
      ip: null,
    });
    if (!posted.ok) throw new Error(`expected the delivery to post: ${posted.error.code}`);
    expect(posted.value.status).toBe('posted');
    expect(posted.value.costAmount).toBe('60.000000');
    expect(posted.value.lines[0]?.unitCost).toBe('10.000000');
    expect(posted.value.lines[0]?.costAmount).toBe('60.000000');

    const [balanceRows] = await handle.pool.query<RowDataPacket[]>(
      'select qty, total_value from inventory_balances where item_id = ?',
      [itemId],
    );
    expect(String(balanceRows[0]?.qty)).toBe('4.000000');
    expect(String(balanceRows[0]?.total_value)).toBe('40.000000');

    const [issueRows] = await handle.pool.query<RowDataPacket[]>(
      "select qty_delta, unit_cost, amount_delta from stock_transactions where item_id = ? and movement_type = 'issue' and source_type = 'sales_shipment'",
      [itemId],
    );
    expect(issueRows).toHaveLength(1);
    expect(String(issueRows[0]?.qty_delta)).toBe('-6.000000');
    expect(String(issueRows[0]?.unit_cost)).toBe('10.000000');
    expect(String(issueRows[0]?.amount_delta)).toBe('-60.000000');

    const [lineRows] = await handle.pool.query<RowDataPacket[]>(
      'select delivered_qty from sales_order_lines where sales_order_id = ?',
      [postedOrderId],
    );
    expect(String(lineRows[0]?.delivered_qty)).toBe('6.000000');

    const [journalRows] = await handle.pool.query<RowDataPacket[]>(
      "select id from journal_entries where source_type = 'delivery' and source_id = ?",
      [postedDeliveryId],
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
    expect(String(byCode.get('5401')?.debit)).toBe('60.000000');
    expect(String(byCode.get('1405')?.credit)).toBe('60.000000');
  });

  it('refuses to deliver more than the order has outstanding', async () => {
    const [lineRows] = await handle.pool.query<RowDataPacket[]>(
      'select id from sales_order_lines where sales_order_id = ?',
      [postedOrderId],
    );
    const orderLineId = (lineRows[0]?.id as string | undefined) ?? '';
    const created = await createDelivery.execute({
      companyId,
      actorId,
      ip: null,
      salesOrderId: postedOrderId,
      deliveryDate: SALES_DATE,
      lines: [{ salesOrderLineId: orderLineId, quantity: '5' }],
    });
    expect(created.ok).toBe(false);
    if (created.ok) return;
    expect(created.error.code).toBe('SALES.OVER_DELIVERY');
  });

  it('warns above the credit limit in warn mode and refuses in block mode', async () => {
    await handle.pool.query('update parties set credit_limit_amount = ? where id = ?', [
      '100.000000',
      customerId,
    ]);
    await handle.pool.query("update companies set credit_check_mode = 'warn' where id = ?", [
      companyId,
    ]);

    const warned = await createOrder.execute({
      companyId,
      actorId,
      ip: null,
      customerPartyId: customerId,
      warehouseId,
      orderDate: SALES_DATE,
      lines: [{ itemId, quantity: '10', unitPrice: '12.5', taxRate: '0.13' }],
    });
    if (!warned.ok) throw new Error(warned.error.code);
    await submitOrder.execute(companyId, warned.value.id, actorId, null);
    const approved = await approveOrder.execute(companyId, warned.value.id, actorId, null);
    if (!approved.ok) throw new Error(approved.error.code);
    expect(approved.value.status).toBe('approved');
    expect(approved.value.creditWarning).not.toBeNull();
    expect(approved.value.creditWarning?.limit).toBe('100.000000');
    expect(approved.value.creditWarning?.exceededBy).toBe('41.250000');

    await handle.pool.query('update parties set credit_limit_amount = ? where id = ?', [
      '10.000000',
      customerId,
    ]);
    await handle.pool.query("update companies set credit_check_mode = 'block' where id = ?", [
      companyId,
    ]);

    const refused = await createOrder.execute({
      companyId,
      actorId,
      ip: null,
      customerPartyId: customerId,
      warehouseId,
      orderDate: SALES_DATE,
      lines: [{ itemId, quantity: '2', unitPrice: '12.5', taxRate: '0.13' }],
    });
    if (!refused.ok) throw new Error(refused.error.code);
    await submitOrder.execute(companyId, refused.value.id, actorId, null);
    const breach = await approveOrder.execute(companyId, refused.value.id, actorId, null);
    expect(breach.ok).toBe(false);
    if (breach.ok) return;
    expect(breach.error.code).toBe('SALES.CREDIT_LIMIT_EXCEEDED');
  });
});

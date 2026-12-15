import type { RowDataPacket } from 'mysql2/promise';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import {
  AllocateUseCase,
  ApproveDeliveryUseCase,
  ApproveGoodsReceiptUseCase,
  ApprovePaymentUseCase,
  ApprovePurchaseInvoiceUseCase,
  ApprovePurchaseOrderUseCase,
  ApproveReceiptUseCase,
  ApproveSalesInvoiceUseCase,
  ApproveSalesOrderUseCase,
  CreateDeliveryUseCase,
  CreateGoodsReceiptUseCase,
  CreatePaymentUseCase,
  CreatePurchaseInvoiceUseCase,
  CreatePurchaseOrderUseCase,
  CreateReceiptUseCase,
  CreateSalesInvoiceUseCase,
  CreateSalesOrderUseCase,
  GetReceiptUseCase,
  JournalReverser,
  MappingAccountResolver,
  PostDeliveryUseCase,
  PostGoodsReceiptUseCase,
  PostPaymentUseCase,
  PostPurchaseInvoiceUseCase,
  PostReceiptUseCase,
  PostSalesInvoiceUseCase,
  PostStockMovementUseCase,
  PostingService,
  ReverseReceiptUseCase,
  SubmitDeliveryUseCase,
  SubmitGoodsReceiptUseCase,
  SubmitPaymentUseCase,
  SubmitPurchaseInvoiceUseCase,
  SubmitPurchaseOrderUseCase,
  SubmitReceiptUseCase,
  SubmitSalesInvoiceUseCase,
  SubmitSalesOrderUseCase,
  SuggestAllocationsUseCase,
  UnallocateUseCase,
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
  DrizzlePaymentRepository,
  DrizzlePeriodRepository,
  DrizzlePurchaseInvoiceRepository,
  DrizzlePurchaseOrderRepository,
  DrizzleReceiptRepository,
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

const ARAP_DATE = '2026-12-20';
const DELIVERY_DATE = '2026-12-10';
const UNIT_PRICE = '12.5';
const TAX_RATE = '0.13';

describeIfDatabase('arap: receipts, payments and allocation', () => {
  let handle: DatabaseHandle;
  let unitOfWork: DrizzleUnitOfWork;
  let openItems: DrizzleOpenItemRepository;

  let createReceipt: CreateReceiptUseCase;
  let submitReceipt: SubmitReceiptUseCase;
  let approveReceipt: ApproveReceiptUseCase;
  let postReceipt: PostReceiptUseCase;
  let reverseReceipt: ReverseReceiptUseCase;
  let getReceipt: GetReceiptUseCase;

  let createPayment: CreatePaymentUseCase;
  let submitPayment: SubmitPaymentUseCase;
  let approvePayment: ApprovePaymentUseCase;
  let postPayment: PostPaymentUseCase;

  let allocate: AllocateUseCase;
  let unallocate: UnallocateUseCase;
  let suggest: SuggestAllocationsUseCase;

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

  let companyId: string;
  let warehouseId: string;
  let actorId: string;
  let itemId: string;
  let uomId: string;
  let customerId: string;
  let otherCustomerId: string;
  let supplierId: string;

  let invoiceA = '';
  let invoiceB = '';
  let invoiceC = '';
  let invoiceD = '';
  let otherInvoiceId = '';
  let purchaseInvoiceId = '';

  const orderIds: string[] = [];
  const deliveryIds: string[] = [];
  const invoiceIds: string[] = [];
  const purchaseOrderIds: string[] = [];
  const purchaseReceiptIds: string[] = [];
  const purchaseInvoiceIds: string[] = [];
  const receiptIds: string[] = [];
  const paymentIds: string[] = [];

  const short = Date.now().toString(36).slice(-5).toUpperCase();

  async function openItemFor(sourceType: 'sales_invoice' | 'purchase_invoice', sourceId: string) {
    const item = await unitOfWork.transaction((tx) =>
      openItems.findBySource(tx, companyId, sourceType, sourceId),
    );
    if (!item) throw new Error(`expected an open item for ${sourceId}`);
    return item.snapshot;
  }

  async function journalFor(sourceType: string, sourceId: string) {
    const [rows] = await handle.pool.query<RowDataPacket[]>(
      `select a.code as code, l.debit_amount as debit, l.credit_amount as credit
         from ledger_entries l
         join journal_entries j on j.id = l.journal_entry_id
         join accounts a on a.id = l.account_id
        where j.source_type = ? and j.source_id = ?`,
      [sourceType, sourceId],
    );
    const map = new Map<string, { debit: string; credit: string }>();
    for (const row of rows) {
      map.set(row.code as string, {
        debit: String(row.debit),
        credit: String(row.credit),
      });
    }
    return map;
  }

  async function sell(customer: string, deliveryQuantity: string) {
    const order = await createSalesOrder.execute({
      companyId,
      actorId,
      ip: null,
      customerPartyId: customer,
      warehouseId,
      orderDate: DELIVERY_DATE,
      lines: [{ itemId, quantity: deliveryQuantity, unitPrice: UNIT_PRICE, taxRate: TAX_RATE }],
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
      deliveryDate: DELIVERY_DATE,
      lines: [
        {
          salesOrderLineId: order.value.lines[0]?.id ?? '',
          quantity: deliveryQuantity,
        },
      ],
    });
    if (!delivery.ok) throw new Error(`delivery: ${delivery.error.code}`);
    deliveryIds.push(delivery.value.id);
    await submitDelivery.execute(companyId, delivery.value.id, actorId, null);
    await approveDelivery.execute(companyId, delivery.value.id, actorId, null);
    const posted = await postDelivery.execute({
      companyId,
      id: delivery.value.id,
      actorId,
      ip: null,
    });
    if (!posted.ok) throw new Error(`post delivery: ${posted.error.code}`);
    return {
      deliveryId: delivery.value.id,
      deliveryLineId: delivery.value.lines[0]?.id ?? '',
    };
  }

  async function invoiceDelivery(
    delivery: { deliveryId: string; deliveryLineId: string },
    quantity: string,
    invoiceDate: string,
  ): Promise<string> {
    const created = await createSalesInvoice.execute({
      companyId,
      actorId,
      ip: null,
      deliveryId: delivery.deliveryId,
      invoiceDate,
      lines: [
        {
          deliveryLineId: delivery.deliveryLineId,
          quantity,
          unitPrice: UNIT_PRICE,
          taxRate: TAX_RATE,
        },
      ],
    });
    if (!created.ok) throw new Error(`invoice: ${created.error.code}`);
    invoiceIds.push(created.value.id);
    await submitSalesInvoice.execute(companyId, created.value.id, actorId, null);
    await approveSalesInvoice.execute(companyId, created.value.id, actorId, null);
    const posted = await postSalesInvoice.execute({
      companyId,
      id: created.value.id,
      actorId,
      ip: null,
    });
    if (!posted.ok) throw new Error(`post invoice: ${posted.error.code}`);
    return created.value.id;
  }

  async function postReceiptDocument(
    amount: string,
    method: 'bank' | 'cash' = 'bank',
    customerPartyId: string = customerId,
  ) {
    const created = await createReceipt.execute({
      companyId,
      actorId,
      ip: null,
      customerPartyId,
      receiptDate: ARAP_DATE,
      method,
      amount,
    });
    if (!created.ok) throw new Error(`receipt: ${created.error.code}`);
    receiptIds.push(created.value.id);
    await submitReceipt.execute(companyId, created.value.id, actorId, null);
    await approveReceipt.execute(companyId, created.value.id, actorId, null);
    const posted = await postReceipt.execute({
      companyId,
      id: created.value.id,
      actorId,
      ip: null,
    });
    if (!posted.ok) throw new Error(`post receipt: ${posted.error.code}`);
    return posted.value;
  }

  beforeAll(async () => {
    handle = createDatabase(DATABASE_URL as string, 4);
    unitOfWork = new DrizzleUnitOfWork(handle.db);

    const orders = new DrizzleSalesOrderRepository();
    const deliveries = new DrizzleDeliveryRepository();
    const invoices = new DrizzleSalesInvoiceRepository();
    const purchaseOrders = new DrizzlePurchaseOrderRepository();
    const goodsReceipts = new DrizzleGoodsReceiptRepository();
    const purchaseInvoices = new DrizzlePurchaseInvoiceRepository();
    const receipts = new DrizzleReceiptRepository();
    const payments = new DrizzlePaymentRepository();
    const allocations = new DrizzleAllocationRepository();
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
    const clock = new FixedClock(new Date(`${ARAP_DATE}T02:00:00.000Z`));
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
    reverseReceipt = new ReverseReceiptUseCase(
      unitOfWork,
      receipts,
      allocations,
      companies,
      sequences,
      audit,
      clock,
      ids,
    );
    getReceipt = new GetReceiptUseCase(unitOfWork, receipts);

    createPayment = new CreatePaymentUseCase(
      unitOfWork,
      payments,
      parties,
      companies,
      sequences,
      audit,
      clock,
      ids,
    );
    submitPayment = new SubmitPaymentUseCase(unitOfWork, payments, audit, clock, ids);
    approvePayment = new ApprovePaymentUseCase(unitOfWork, payments, audit, clock, ids);
    postPayment = new PostPaymentUseCase(
      unitOfWork,
      payments,
      allocations,
      posting,
      reverser,
      companies,
      audit,
      clock,
      ids,
    );

    allocate = new AllocateUseCase(
      unitOfWork,
      receipts,
      payments,
      openItems,
      allocations,
      audit,
      clock,
      ids,
    );
    unallocate = new UnallocateUseCase(
      unitOfWork,
      receipts,
      payments,
      openItems,
      allocations,
      audit,
      clock,
      ids,
    );
    suggest = new SuggestAllocationsUseCase(unitOfWork, receipts, payments, openItems);

    createSalesOrder = new CreateSalesOrderUseCase(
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
    submitSalesOrder = new SubmitSalesOrderUseCase(unitOfWork, orders, audit, clock, ids);
    approveSalesOrder = new ApproveSalesOrderUseCase(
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
      sku: `AR${short}`,
      name: 'Settled widget',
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
        paymentTermsDays: 30,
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
    customerId = await makeParty(`RC${short}`, 'Receipt customer', ['customer']);
    otherCustomerId = await makeParty(`RO${short}`, 'Other customer', ['customer']);
    // The supplier also holds the customer role so a receipt from it tests the
    // direction check without tripping the party check first.
    supplierId = await makeParty(`PS${short}`, 'Paid supplier', ['customer', 'supplier']);

    const stock = await postMovement.execute({
      kind: 'receipt',
      companyId,
      actorId,
      ip: null,
      warehouseId,
      itemId,
      quantity: '100',
      unitCost: '10',
      movementDate: DELIVERY_DATE,
      reason: 'Opening stock for the settlement test',
    });
    if (!stock.ok) throw new Error(`expected stock in: ${stock.error.code}`);

    // Three invoices from one delivery, and a fourth from another, so one
    // receipt can settle several invoices and one invoice can take several.
    const firstDelivery = await sell(customerId, '10');
    invoiceA = await invoiceDelivery(firstDelivery, '3', '2026-12-18');
    invoiceB = await invoiceDelivery(firstDelivery, '3', '2026-12-19');
    invoiceC = await invoiceDelivery(firstDelivery, '4', '2026-12-20');
    const secondDelivery = await sell(customerId, '5');
    invoiceD = await invoiceDelivery(secondDelivery, '5', '2026-12-20');

    const otherDelivery = await sell(otherCustomerId, '5');
    otherInvoiceId = await invoiceDelivery(otherDelivery, '5', '2026-12-20');

    const purchaseOrder = await createPurchaseOrder.execute({
      companyId,
      actorId,
      ip: null,
      supplierPartyId: supplierId,
      warehouseId,
      orderDate: DELIVERY_DATE,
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
      receiptDate: DELIVERY_DATE,
      lines: [
        {
          purchaseOrderLineId: purchaseOrder.value.lines[0]?.id ?? '',
          quantity: '10',
        },
      ],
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
      invoiceDate: ARAP_DATE,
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
    purchaseInvoiceId = purchaseInvoice.value.id;
    await submitPurchaseInvoice.execute(companyId, purchaseInvoiceId, actorId, null);
    await approvePurchaseInvoice.execute(companyId, purchaseInvoiceId, actorId, null);
    const postedInvoice = await postPurchaseInvoice.execute({
      companyId,
      id: purchaseInvoiceId,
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
        ...paymentIds,
      ].filter((id) => id.length > 0);
      if (documents.length > 0) {
        const [ownRows] = await handle.pool.query<RowDataPacket[]>(
          `select id from journal_entries
            where source_type in ('sales_invoice','delivery','purchase_invoice','goods_receipt','receipt','payment')
              and source_id in (?)`,
          [documents],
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

      if (receiptIds.length > 0) {
        await handle.pool.query('delete from allocations where receipt_id in (?)', [receiptIds]);
      }
      if (paymentIds.length > 0) {
        await handle.pool.query('delete from allocations where payment_id in (?)', [paymentIds]);
      }
      if (receiptIds.length > 0) {
        await handle.pool.query('delete from receipts where id in (?)', [receiptIds]);
      }
      if (paymentIds.length > 0) {
        await handle.pool.query('delete from payments where id in (?)', [paymentIds]);
      }
      await handle.pool.query('delete from open_items where party_id in (?)', [
        [customerId, otherCustomerId, supplierId],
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
        [customerId, otherCustomerId, supplierId],
      ]);
    }
    await handle.pool.end();
  });

  it('posts a receipt with rule 7 and leaves every invoice untouched', async () => {
    const posted = await postReceiptDocument('84.75');
    expect(posted.docNo).toMatch(/^RC-/);
    expect(posted.status).toBe('posted');
    expect(posted.allocatedAmount).toBe('0.000000');
    expect(posted.unallocatedAmount).toBe('84.750000');

    const journal = await journalFor('receipt', posted.id);
    expect(journal.get('1002')?.debit).toBe('84.750000');
    expect(journal.get('1122')?.credit).toBe('84.750000');

    const invoice = await openItemFor('sales_invoice', invoiceA);
    expect(invoice.status).toBe('open');
    expect(invoice.remainingAmount.toStorageString()).toBe('42.375000');
  });

  it('suggests oldest first and allocates one receipt across two invoices', async () => {
    const receipt = receiptIds[0] as string;
    const proposed = await suggest.execute({ companyId, kind: 'receipt', id: receipt });
    if (!proposed.ok) throw new Error(proposed.error.code);
    expect(proposed.value.map((entry) => entry.sourceNo)).toHaveLength(2);
    expect(proposed.value[0]?.suggestedAmount).toBe('42.375000');
    expect(proposed.value[1]?.suggestedAmount).toBe('42.375000');

    const applied = await allocate.execute({
      companyId,
      kind: 'receipt',
      id: receipt,
      actorId,
      ip: null,
      allocations: proposed.value.map((entry) => ({
        openItemId: entry.openItemId,
        amount: entry.suggestedAmount,
      })),
    });
    expect(applied.ok).toBe(true);

    const first = await openItemFor('sales_invoice', invoiceA);
    const second = await openItemFor('sales_invoice', invoiceB);
    expect(first.status).toBe('settled');
    expect(second.status).toBe('settled');

    const view = await getReceipt.execute(companyId, receipt);
    if (!view.ok) throw new Error(view.error.code);
    expect(view.value.allocatedAmount).toBe('84.750000');
    expect(view.value.allocations).toHaveLength(2);
  });

  it('un-allocates without touching the ledger and can allocate again', async () => {
    const receipt = receiptIds[0] as string;
    const view = await getReceipt.execute(companyId, receipt);
    if (!view.ok) throw new Error(view.error.code);
    const aItem = await openItemFor('sales_invoice', invoiceA);
    const allocation = view.value.allocations.find((entry) => entry.openItemId === aItem.id);
    if (!allocation) throw new Error('expected an allocation to invoice A');

    const removed = await unallocate.execute({
      companyId,
      kind: 'receipt',
      id: receipt,
      allocationId: allocation.id,
      actorId,
      ip: null,
    });
    expect(removed.ok).toBe(true);

    const reopened = await openItemFor('sales_invoice', invoiceA);
    expect(reopened.status).toBe('open');
    expect(reopened.remainingAmount.toStorageString()).toBe('42.375000');

    const journal = await journalFor('receipt', receipt);
    expect(journal.get('1002')?.debit).toBe('84.750000');

    const again = await allocate.execute({
      companyId,
      kind: 'receipt',
      id: receipt,
      actorId,
      ip: null,
      allocations: [{ openItemId: reopened.id, amount: '42.375000' }],
    });
    expect(again.ok).toBe(true);
  });

  it('settles one invoice with two receipts', async () => {
    const first = await postReceiptDocument('20');
    const second = await postReceiptDocument('36.5');
    const invoice = await openItemFor('sales_invoice', invoiceC);

    await allocate.execute({
      companyId,
      kind: 'receipt',
      id: first.id,
      actorId,
      ip: null,
      allocations: [{ openItemId: invoice.id, amount: '20' }],
    });
    const partial = await openItemFor('sales_invoice', invoiceC);
    expect(partial.status).toBe('partial');
    expect(partial.remainingAmount.toStorageString()).toBe('36.500000');

    await allocate.execute({
      companyId,
      kind: 'receipt',
      id: second.id,
      actorId,
      ip: null,
      allocations: [{ openItemId: invoice.id, amount: '36.5' }],
    });
    const settled = await openItemFor('sales_invoice', invoiceC);
    expect(settled.status).toBe('settled');
    expect(settled.remainingAmount.toStorageString()).toBe('0.000000');
  });

  it('refuses an allocation that overdraws the document, the item, the party or the direction', async () => {
    const receipt = await postReceiptDocument('50');
    const fourth = await openItemFor('sales_invoice', invoiceD);

    const overDocument = await allocate.execute({
      companyId,
      kind: 'receipt',
      id: receipt.id,
      actorId,
      ip: null,
      allocations: [{ openItemId: fourth.id, amount: '60' }],
    });
    expect(overDocument.ok).toBe(false);
    if (!overDocument.ok) expect(overDocument.error.code).toBe('ARAP.DOCUMENT_OVER_ALLOCATED');

    const ok = await allocate.execute({
      companyId,
      kind: 'receipt',
      id: receipt.id,
      actorId,
      ip: null,
      allocations: [{ openItemId: fourth.id, amount: '50' }],
    });
    expect(ok.ok).toBe(true);

    const overItem = await allocate.execute({
      companyId,
      kind: 'receipt',
      id: receipt.id,
      actorId,
      ip: null,
      allocations: [{ openItemId: fourth.id, amount: '1' }],
    });
    expect(overItem.ok).toBe(false);
    if (!overItem.ok) expect(overItem.error.code).toBe('ARAP.DOCUMENT_OVER_ALLOCATED');

    const small = await postReceiptDocument('10');
    const payable = await openItemFor('purchase_invoice', purchaseInvoiceId);
    const supplierReceipt = await postReceiptDocument('10', 'bank', supplierId);
    const wrongType = await allocate.execute({
      companyId,
      kind: 'receipt',
      id: supplierReceipt.id,
      actorId,
      ip: null,
      allocations: [{ openItemId: payable.id, amount: '10' }],
    });
    expect(wrongType.ok).toBe(false);
    if (!wrongType.ok) expect(wrongType.error.code).toBe('ARAP.ALLOCATION_TYPE_MISMATCH');

    const otherInvoice = await openItemFor('sales_invoice', otherInvoiceId);
    const wrongParty = await allocate.execute({
      companyId,
      kind: 'receipt',
      id: small.id,
      actorId,
      ip: null,
      allocations: [{ openItemId: otherInvoice.id, amount: '10' }],
    });
    expect(wrongParty.ok).toBe(false);
    if (!wrongParty.ok) expect(wrongParty.error.code).toBe('ARAP.ALLOCATION_PARTY_MISMATCH');
  });

  it('refuses to reverse an allocated receipt, then reverses it once cleared', async () => {
    const receipt = await postReceiptDocument('20');
    const fourth = await openItemFor('sales_invoice', invoiceD);
    const remaining = fourth.remainingAmount.toStorageString();

    await allocate.execute({
      companyId,
      kind: 'receipt',
      id: receipt.id,
      actorId,
      ip: null,
      allocations: [{ openItemId: fourth.id, amount: '20' }],
    });

    const blocked = await reverseReceipt.execute({
      companyId,
      id: receipt.id,
      actorId,
      ip: null,
    });
    expect(blocked.ok).toBe(false);
    if (!blocked.ok) expect(blocked.error.code).toBe('ARAP.RECEIPT_HAS_ALLOCATIONS');

    const view = await getReceipt.execute(companyId, receipt.id);
    if (!view.ok) throw new Error(view.error.code);
    const allocation = view.value.allocations[0];
    if (!allocation) throw new Error('expected an allocation');
    await unallocate.execute({
      companyId,
      kind: 'receipt',
      id: receipt.id,
      allocationId: allocation.id,
      actorId,
      ip: null,
    });

    const opened = await reverseReceipt.execute({
      companyId,
      id: receipt.id,
      actorId,
      ip: null,
    });
    if (!opened.ok) throw new Error(opened.error.code);
    expect(opened.value.status).toBe('draft');
    expect(opened.value.reversalOfId).toBe(receipt.id);
    receiptIds.push(opened.value.id);

    await submitReceipt.execute(companyId, opened.value.id, actorId, null);
    await approveReceipt.execute(companyId, opened.value.id, actorId, null);
    const posted = await postReceipt.execute({
      companyId,
      id: opened.value.id,
      actorId,
      ip: null,
    });
    if (!posted.ok) throw new Error(posted.error.code);
    expect(posted.value.status).toBe('posted');

    const original = await getReceipt.execute(companyId, receipt.id);
    if (!original.ok) throw new Error(original.error.code);
    expect(original.value.status).toBe('reversed');

    const reopened = await openItemFor('sales_invoice', invoiceD);
    expect(reopened.remainingAmount.toStorageString()).toBe(remaining);

    const [reversalRows] = await handle.pool.query<RowDataPacket[]>(
      `select j.id from journal_entries j
         join journal_entries original on original.id = j.source_id
        where j.source_type = 'journal_reversal'
          and original.source_type = 'receipt'
          and original.source_id = ?`,
      [receipt.id],
    );
    expect(reversalRows).toHaveLength(1);
  });

  it('pays a supplier with rule 8 and settles the payable', async () => {
    const created = await createPayment.execute({
      companyId,
      actorId,
      ip: null,
      supplierPartyId: supplierId,
      paymentDate: ARAP_DATE,
      method: 'bank',
      amount: '113',
    });
    if (!created.ok) throw new Error(created.error.code);
    paymentIds.push(created.value.id);
    await submitPayment.execute(companyId, created.value.id, actorId, null);
    await approvePayment.execute(companyId, created.value.id, actorId, null);
    const posted = await postPayment.execute({
      companyId,
      id: created.value.id,
      actorId,
      ip: null,
    });
    if (!posted.ok) throw new Error(posted.error.code);
    expect(posted.value.docNo).toMatch(/^PY-/);

    const journal = await journalFor('payment', posted.value.id);
    expect(journal.get('2202')?.debit).toBe('113.000000');
    expect(journal.get('1002')?.credit).toBe('113.000000');

    const payable = await openItemFor('purchase_invoice', purchaseInvoiceId);
    const proposed = await suggest.execute({
      companyId,
      kind: 'payment',
      id: posted.value.id,
    });
    if (!proposed.ok) throw new Error(proposed.error.code);
    expect(proposed.value).toHaveLength(1);
    expect(proposed.value[0]?.openItemId).toBe(payable.id);

    const applied = await allocate.execute({
      companyId,
      kind: 'payment',
      id: posted.value.id,
      actorId,
      ip: null,
      allocations: [{ openItemId: payable.id, amount: '113' }],
    });
    expect(applied.ok).toBe(true);

    const settled = await openItemFor('purchase_invoice', purchaseInvoiceId);
    expect(settled.status).toBe('settled');
    expect(settled.remainingAmount.toStorageString()).toBe('0.000000');
  });
});

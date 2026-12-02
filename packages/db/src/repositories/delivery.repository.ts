import type {
  Delivery,
  DeliveryLineProps,
  DeliveryLineRow,
  DeliveryListRow,
  DeliveryRepository,
  DocumentStatus,
  ListDeliveriesFilter,
} from '@wistally/domain';
import { Delivery as DeliveryModel } from '@wistally/domain';
import type { Tx } from '@wistally/kernel';
import { Money, Quantity } from '@wistally/kernel';
import { type SQL, and, asc, desc, eq, inArray } from 'drizzle-orm';
import { alias } from 'drizzle-orm/mysql-core';

import type { Database } from '../client.js';
import { items, uoms } from '../schema/catalog.js';
import { warehouses } from '../schema/org.js';
import { parties } from '../schema/party.js';
import { deliveries, deliveryLines, salesOrders } from '../schema/sales.js';
import { asDb } from './tx.js';

type DeliveryRow = typeof deliveries.$inferSelect;
type LineRow = typeof deliveryLines.$inferSelect;

type LabeledLineRow = LineRow & {
  readonly itemSku: string;
  readonly itemName: string;
  readonly baseUomCode: string;
  readonly currency: string;
};

function toLineProps(row: LineRow, currency: string): DeliveryLineProps {
  return {
    id: row.id,
    deliveryId: row.deliveryId,
    salesOrderLineId: row.salesOrderLineId,
    lineNo: row.lineNo,
    itemId: row.itemId,
    quantity: Quantity.fromString(row.quantity),
    unitPrice: Money.fromString(row.unitPrice, currency),
    taxRate: Quantity.fromString(row.taxRate),
    netAmount: Money.fromString(row.netAmount, currency),
    taxAmount: Money.fromString(row.taxAmount, currency),
    grossAmount: Money.fromString(row.grossAmount, currency),
    unitCost: row.unitCost === null ? null : Money.fromString(row.unitCost, currency),
    costAmount: row.costAmount === null ? null : Money.fromString(row.costAmount, currency),
    invoicedQuantity: Quantity.fromString(row.invoicedQty),
    returnedQuantity: Quantity.fromString(row.returnedQty),
  };
}

function toLineRow(row: LabeledLineRow): DeliveryLineRow {
  return {
    line: toLineProps(row, row.currency),
    itemSku: row.itemSku,
    itemName: row.itemName,
    baseUomCode: row.baseUomCode,
  };
}

function toDelivery(row: DeliveryRow, lines: readonly DeliveryLineProps[]): Delivery {
  return DeliveryModel.rehydrate({
    id: row.id,
    companyId: row.companyId,
    docNo: row.docNo,
    salesOrderId: row.salesOrderId,
    customerPartyId: row.customerPartyId,
    warehouseId: row.warehouseId,
    deliveryDate: row.deliveryDate,
    status: row.status as DocumentStatus,
    currency: row.currency,
    netAmount: Money.fromString(row.netAmount, row.currency),
    taxAmount: Money.fromString(row.taxAmount, row.currency),
    grossAmount: Money.fromString(row.grossAmount, row.currency),
    costAmount: row.costAmount === null ? null : Money.fromString(row.costAmount, row.currency),
    note: row.note,
    lines,
    postedAt: row.postedAt,
    postedBy: row.postedBy,
    reversalOfId: row.reversalOfId,
    createdAt: row.createdAt,
    createdBy: row.createdBy,
    updatedAt: row.updatedAt,
    updatedBy: row.updatedBy,
    version: row.version,
  });
}

function lineValues(delivery: Delivery) {
  const props = delivery.snapshot;
  return props.lines.map((line) => ({
    id: line.id,
    companyId: props.companyId,
    deliveryId: props.id,
    salesOrderLineId: line.salesOrderLineId,
    itemId: line.itemId,
    lineNo: line.lineNo,
    quantity: line.quantity.toStorageString(),
    unitPrice: line.unitPrice.toStorageString(),
    taxRate: line.taxRate.toStorageString(),
    netAmount: line.netAmount.toStorageString(),
    taxAmount: line.taxAmount.toStorageString(),
    grossAmount: line.grossAmount.toStorageString(),
    unitCost: line.unitCost?.toStorageString() ?? null,
    costAmount: line.costAmount?.toStorageString() ?? null,
    invoicedQty: line.invoicedQuantity.toStorageString(),
    returnedQty: line.returnedQuantity.toStorageString(),
  }));
}

function headerValues(delivery: Delivery) {
  const props = delivery.snapshot;
  return {
    status: props.status,
    netAmount: props.netAmount.toStorageString(),
    taxAmount: props.taxAmount.toStorageString(),
    grossAmount: props.grossAmount.toStorageString(),
    costAmount: props.costAmount?.toStorageString() ?? null,
    note: props.note,
    postedAt: props.postedAt,
    postedBy: props.postedBy,
    updatedAt: props.updatedAt,
    updatedBy: props.updatedBy,
    version: props.version,
  };
}

async function labeledLines(
  db: Database,
  companyId: string,
  deliveryIds: readonly string[],
): Promise<Map<string, DeliveryLineRow[]>> {
  const byDelivery = new Map<string, DeliveryLineRow[]>();
  if (deliveryIds.length === 0) {
    return byDelivery;
  }
  const rows: LabeledLineRow[] = await db
    .select({
      id: deliveryLines.id,
      companyId: deliveryLines.companyId,
      deliveryId: deliveryLines.deliveryId,
      salesOrderLineId: deliveryLines.salesOrderLineId,
      itemId: deliveryLines.itemId,
      lineNo: deliveryLines.lineNo,
      quantity: deliveryLines.quantity,
      unitPrice: deliveryLines.unitPrice,
      taxRate: deliveryLines.taxRate,
      netAmount: deliveryLines.netAmount,
      taxAmount: deliveryLines.taxAmount,
      grossAmount: deliveryLines.grossAmount,
      unitCost: deliveryLines.unitCost,
      costAmount: deliveryLines.costAmount,
      invoicedQty: deliveryLines.invoicedQty,
      returnedQty: deliveryLines.returnedQty,
      itemSku: items.sku,
      itemName: items.name,
      baseUomCode: uoms.code,
      currency: deliveries.currency,
    })
    .from(deliveryLines)
    .innerJoin(items, eq(items.id, deliveryLines.itemId))
    .innerJoin(uoms, eq(uoms.id, items.baseUomId))
    .innerJoin(deliveries, eq(deliveries.id, deliveryLines.deliveryId))
    .where(
      and(
        eq(deliveryLines.companyId, companyId),
        inArray(deliveryLines.deliveryId, [...deliveryIds]),
      ),
    )
    .orderBy(asc(deliveryLines.deliveryId), asc(deliveryLines.lineNo));

  for (const row of rows) {
    const lineRow = toLineRow(row);
    const list = byDelivery.get(row.deliveryId);
    if (list) {
      list.push(lineRow);
    } else {
      byDelivery.set(row.deliveryId, [lineRow]);
    }
  }
  return byDelivery;
}

async function loadDeliveries(
  db: Database,
  companyId: string,
  conditions: readonly SQL[],
  limit: number,
): Promise<DeliveryListRow[]> {
  const originals = alias(deliveries, 'reversed_delivery');
  const headers = await db
    .select({
      delivery: deliveries,
      orderDocNo: salesOrders.docNo,
      customerCode: parties.code,
      customerName: parties.name,
      warehouseCode: warehouses.code,
      warehouseName: warehouses.name,
      reversalOfDocNo: originals.docNo,
    })
    .from(deliveries)
    .innerJoin(salesOrders, eq(salesOrders.id, deliveries.salesOrderId))
    .innerJoin(parties, eq(parties.id, deliveries.customerPartyId))
    .innerJoin(warehouses, eq(warehouses.id, deliveries.warehouseId))
    .leftJoin(originals, eq(originals.id, deliveries.reversalOfId))
    .where(and(...conditions))
    .orderBy(desc(deliveries.deliveryDate), desc(deliveries.createdAt), desc(deliveries.id))
    .limit(limit);
  if (headers.length === 0) {
    return [];
  }

  const lines = await labeledLines(
    db,
    companyId,
    headers.map((header) => header.delivery.id),
  );
  return headers.map((header) => {
    const lineRows = lines.get(header.delivery.id) ?? [];
    return {
      delivery: toDelivery(
        header.delivery,
        lineRows.map((row) => row.line),
      ),
      orderDocNo: header.orderDocNo,
      customerCode: header.customerCode,
      customerName: header.customerName,
      warehouseCode: header.warehouseCode,
      warehouseName: header.warehouseName,
      reversalOfDocNo: header.reversalOfDocNo,
      lines: lineRows,
    };
  });
}

/**
 * Delivery persistence.
 *
 * The cost columns stay null until the delivery posts, so a half-finished
 * posting that rolled back leaves no invented cost behind.
 */
export class DrizzleDeliveryRepository implements DeliveryRepository {
  async insert(tx: Tx, delivery: Delivery): Promise<void> {
    const db = asDb(tx);
    const props = delivery.snapshot;
    await db.insert(deliveries).values({
      id: props.id,
      companyId: props.companyId,
      docNo: props.docNo,
      salesOrderId: props.salesOrderId,
      customerPartyId: props.customerPartyId,
      warehouseId: props.warehouseId,
      deliveryDate: props.deliveryDate,
      currency: props.currency,
      reversalOfId: props.reversalOfId,
      ...headerValues(delivery),
      createdAt: props.createdAt,
      createdBy: props.createdBy,
    });
    await db.insert(deliveryLines).values(lineValues(delivery));
  }

  async update(tx: Tx, delivery: Delivery): Promise<boolean> {
    const db = asDb(tx);
    const props = delivery.snapshot;
    const [result] = await db
      .update(deliveries)
      .set(headerValues(delivery))
      .where(
        and(
          eq(deliveries.id, props.id),
          eq(deliveries.companyId, props.companyId),
          eq(deliveries.version, props.version - 1),
        ),
      );
    if (result.affectedRows === 0) {
      return false;
    }
    for (const line of props.lines) {
      await db
        .update(deliveryLines)
        .set({
          unitCost: line.unitCost?.toStorageString() ?? null,
          costAmount: line.costAmount?.toStorageString() ?? null,
          invoicedQty: line.invoicedQuantity.toStorageString(),
          returnedQty: line.returnedQuantity.toStorageString(),
        })
        .where(eq(deliveryLines.id, line.id));
    }
    return true;
  }

  async lockById(tx: Tx, companyId: string, id: string): Promise<Delivery | null> {
    const db = asDb(tx);
    const rows = await db
      .select()
      .from(deliveries)
      .where(and(eq(deliveries.companyId, companyId), eq(deliveries.id, id)))
      .for('update');
    const row = rows[0];
    if (!row) {
      return null;
    }
    const lines = await db
      .select()
      .from(deliveryLines)
      .where(eq(deliveryLines.deliveryId, id))
      .orderBy(asc(deliveryLines.lineNo));
    return toDelivery(
      row,
      lines.map((line) => toLineProps(line, row.currency)),
    );
  }

  async findById(tx: Tx, companyId: string, id: string): Promise<DeliveryListRow | null> {
    const rows = await loadDeliveries(
      asDb(tx),
      companyId,
      [eq(deliveries.companyId, companyId), eq(deliveries.id, id)],
      1,
    );
    return rows[0] ?? null;
  }

  async list(tx: Tx, companyId: string, filter: ListDeliveriesFilter): Promise<DeliveryListRow[]> {
    const conditions: SQL[] = [eq(deliveries.companyId, companyId)];
    if (filter.status) {
      conditions.push(eq(deliveries.status, filter.status));
    }
    if (filter.salesOrderId) {
      conditions.push(eq(deliveries.salesOrderId, filter.salesOrderId));
    }
    if (filter.customerPartyId) {
      conditions.push(eq(deliveries.customerPartyId, filter.customerPartyId));
    }
    return loadDeliveries(asDb(tx), companyId, conditions, filter.limit);
  }
}

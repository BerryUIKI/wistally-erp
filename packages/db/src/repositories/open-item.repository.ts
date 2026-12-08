import type {
  AgingPartyRow,
  ListOpenItemsFilter,
  OpenItem,
  OpenItemListRow,
  OpenItemRepository,
  OpenItemSourceType,
  OpenItemStatus,
  OpenItemType,
} from '@wistally/domain';
import { OpenItem as OpenItemModel } from '@wistally/domain';
import type { Tx } from '@wistally/kernel';
import { Money } from '@wistally/kernel';
import { type SQL, and, asc, desc, eq, inArray, sql } from 'drizzle-orm';

import type { Database } from '../client.js';
import { openItems } from '../schema/arap.js';
import { parties } from '../schema/party.js';
import { asDb } from './tx.js';

type OpenItemRow = typeof openItems.$inferSelect;

function toOpenItem(row: OpenItemRow): OpenItem {
  return OpenItemModel.rehydrate({
    id: row.id,
    companyId: row.companyId,
    partyId: row.partyId,
    type: row.type as OpenItemType,
    sourceType: row.sourceType as OpenItemSourceType,
    sourceId: row.sourceId,
    sourceNo: row.sourceNo,
    docDate: row.docDate,
    dueDate: row.dueDate,
    currency: row.currency,
    totalAmount: Money.fromString(row.totalAmount, row.currency),
    settledAmount: Money.fromString(row.settledAmount, row.currency),
    remainingAmount: Money.fromString(row.remainingAmount, row.currency),
    status: row.status as OpenItemStatus,
    createdAt: row.createdAt,
    createdBy: row.createdBy,
    updatedAt: row.updatedAt,
    updatedBy: row.updatedBy,
    version: row.version,
  });
}

export class DrizzleOpenItemRepository implements OpenItemRepository {
  async insert(tx: Tx, item: OpenItem): Promise<void> {
    const props = item.snapshot;
    await asDb(tx).insert(openItems).values({
      id: props.id,
      companyId: props.companyId,
      partyId: props.partyId,
      type: props.type,
      sourceType: props.sourceType,
      sourceId: props.sourceId,
      sourceNo: props.sourceNo,
      docDate: props.docDate,
      dueDate: props.dueDate,
      currency: props.currency,
      totalAmount: props.totalAmount.toStorageString(),
      settledAmount: props.settledAmount.toStorageString(),
      remainingAmount: props.remainingAmount.toStorageString(),
      status: props.status,
      createdAt: props.createdAt,
      createdBy: props.createdBy,
      updatedAt: props.updatedAt,
      updatedBy: props.updatedBy,
      version: props.version,
    });
  }

  async update(tx: Tx, item: OpenItem): Promise<boolean> {
    const props = item.snapshot;
    const [result] = await asDb(tx)
      .update(openItems)
      .set({
        settledAmount: props.settledAmount.toStorageString(),
        remainingAmount: props.remainingAmount.toStorageString(),
        status: props.status,
        updatedAt: props.updatedAt,
        updatedBy: props.updatedBy,
        version: props.version,
      })
      .where(
        and(
          eq(openItems.companyId, props.companyId),
          eq(openItems.id, props.id),
          eq(openItems.version, props.version - 1),
        ),
      );
    return result.affectedRows > 0;
  }

  async lockById(tx: Tx, companyId: string, id: string): Promise<OpenItem | null> {
    const rows = await asDb(tx)
      .select()
      .from(openItems)
      .where(and(eq(openItems.companyId, companyId), eq(openItems.id, id)))
      .limit(1)
      .for('update');
    const row = rows[0];
    return row ? toOpenItem(row) : null;
  }

  async findById(tx: Tx, companyId: string, id: string): Promise<OpenItem | null> {
    const rows = await asDb(tx)
      .select()
      .from(openItems)
      .where(and(eq(openItems.companyId, companyId), eq(openItems.id, id)))
      .limit(1);
    const row = rows[0];
    return row ? toOpenItem(row) : null;
  }

  async findBySource(
    tx: Tx,
    companyId: string,
    sourceType: OpenItemSourceType,
    sourceId: string,
  ): Promise<OpenItem | null> {
    const rows = await asDb(tx)
      .select()
      .from(openItems)
      .where(
        and(
          eq(openItems.companyId, companyId),
          eq(openItems.sourceType, sourceType),
          eq(openItems.sourceId, sourceId),
        ),
      )
      .limit(1);
    const row = rows[0];
    return row ? toOpenItem(row) : null;
  }

  async list(tx: Tx, companyId: string, filter: ListOpenItemsFilter): Promise<OpenItemListRow[]> {
    const db: Database = asDb(tx);
    const conditions: SQL[] = [eq(openItems.companyId, companyId)];
    if (filter.type) {
      conditions.push(eq(openItems.type, filter.type));
    }
    if (filter.partyId) {
      conditions.push(eq(openItems.partyId, filter.partyId));
    }
    if (filter.status) {
      conditions.push(eq(openItems.status, filter.status));
    }
    if (filter.unsettledOnly) {
      conditions.push(inArray(openItems.status, ['open', 'partial']));
    }

    const rows = await db
      .select({
        item: openItems,
        partyCode: parties.code,
        partyName: parties.name,
      })
      .from(openItems)
      .innerJoin(parties, eq(parties.id, openItems.partyId))
      .where(and(...conditions))
      .orderBy(asc(openItems.dueDate), desc(openItems.createdAt))
      .limit(filter.limit);

    return rows.map((row) => ({
      item: toOpenItem(row.item),
      partyCode: row.partyCode,
      partyName: row.partyName,
    }));
  }

  async listAging(
    tx: Tx,
    companyId: string,
    type: OpenItemType,
    asOf: string,
    currency: string,
    limit: number,
  ): Promise<AgingPartyRow[]> {
    const db: Database = asDb(tx);
    const overdue = sql<number>`datediff(${asOf}, ${openItems.dueDate})`;
    const inBucket = (from: number, to: number) =>
      sql<string>`coalesce(sum(case when ${overdue} between ${from} and ${to} then ${openItems.remainingAmount} else 0 end), 0)`;

    return db
      .select({
        partyId: openItems.partyId,
        partyCode: parties.code,
        partyName: parties.name,
        notDue: sql<string>`coalesce(sum(case when ${overdue} <= 0 then ${openItems.remainingAmount} else 0 end), 0)`,
        due1to30: inBucket(1, 30),
        due31to60: inBucket(31, 60),
        due61to90: inBucket(61, 90),
        over90: sql<string>`coalesce(sum(case when ${overdue} >= 91 then ${openItems.remainingAmount} else 0 end), 0)`,
        total: sql<string>`coalesce(sum(${openItems.remainingAmount}), 0)`,
      })
      .from(openItems)
      .innerJoin(parties, eq(parties.id, openItems.partyId))
      .where(
        and(
          eq(openItems.companyId, companyId),
          eq(openItems.type, type),
          eq(openItems.currency, currency),
          inArray(openItems.status, ['open', 'partial']),
        ),
      )
      .groupBy(openItems.partyId, parties.code, parties.name)
      .orderBy(asc(parties.code))
      .limit(limit);
  }

  async sumOutstanding(
    tx: Tx,
    companyId: string,
    partyId: string,
    type: OpenItemType,
    currency: string,
  ): Promise<Money> {
    const [row] = await asDb(tx)
      .select({
        total: sql<string>`coalesce(sum(${openItems.remainingAmount}), 0)`,
      })
      .from(openItems)
      .where(
        and(
          eq(openItems.companyId, companyId),
          eq(openItems.partyId, partyId),
          eq(openItems.type, type),
          eq(openItems.currency, currency),
        ),
      );
    return Money.fromString(String(row?.total ?? '0'), currency);
  }

  async deleteBySource(
    tx: Tx,
    companyId: string,
    sourceType: OpenItemSourceType,
    sourceId: string,
  ): Promise<boolean> {
    const [result] = await asDb(tx)
      .delete(openItems)
      .where(
        and(
          eq(openItems.companyId, companyId),
          eq(openItems.sourceType, sourceType),
          eq(openItems.sourceId, sourceId),
        ),
      );
    return result.affectedRows > 0;
  }
}

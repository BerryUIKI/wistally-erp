import type {
  DocumentStatus,
  ListReceiptsFilter,
  OpenItemStatus,
  PaymentMethod,
  Receipt,
  ReceiptAllocationRow,
  ReceiptDetailRow,
  ReceiptListRow,
  ReceiptRepository,
} from '@wistally/domain';
import { Allocation as AllocationModel, Receipt as ReceiptModel } from '@wistally/domain';
import type { Tx } from '@wistally/kernel';
import { Money } from '@wistally/kernel';
import { type SQL, and, asc, desc, eq, inArray, sql } from 'drizzle-orm';
import { alias } from 'drizzle-orm/mysql-core';

import type { Database } from '../client.js';
import { allocations, openItems, receipts } from '../schema/arap.js';
import { parties } from '../schema/party.js';
import { asDb } from './tx.js';

type ReceiptRow = typeof receipts.$inferSelect;
type AllocationRow = typeof allocations.$inferSelect;

function toReceipt(row: ReceiptRow): Receipt {
  return ReceiptModel.rehydrate({
    id: row.id,
    companyId: row.companyId,
    docNo: row.docNo,
    customerPartyId: row.customerPartyId,
    receiptDate: row.receiptDate,
    method: row.method as PaymentMethod,
    status: row.status as DocumentStatus,
    currency: row.currency,
    amount: Money.fromString(row.amount, row.currency),
    reference: row.reference,
    note: row.note,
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

function toAllocation(row: AllocationRow, currency: string) {
  return AllocationModel.rehydrate({
    id: row.id,
    companyId: row.companyId,
    ownerType: row.receiptId !== null ? 'receipt' : 'payment',
    ownerId: (row.receiptId ?? row.paymentId) as string,
    openItemId: row.openItemId,
    amount: Money.fromString(row.amount, currency),
    createdAt: row.createdAt,
    createdBy: row.createdBy,
  });
}

export class DrizzleReceiptRepository implements ReceiptRepository {
  async insert(tx: Tx, receipt: Receipt): Promise<void> {
    const props = receipt.snapshot;
    await asDb(tx).insert(receipts).values({
      id: props.id,
      companyId: props.companyId,
      docNo: props.docNo,
      customerPartyId: props.customerPartyId,
      receiptDate: props.receiptDate,
      method: props.method,
      currency: props.currency,
      amount: props.amount.toStorageString(),
      reference: props.reference,
      note: props.note,
      status: props.status,
      postedAt: props.postedAt,
      postedBy: props.postedBy,
      reversalOfId: props.reversalOfId,
      createdAt: props.createdAt,
      createdBy: props.createdBy,
      updatedAt: props.updatedAt,
      updatedBy: props.updatedBy,
      version: props.version,
    });
  }

  async update(tx: Tx, receipt: Receipt): Promise<boolean> {
    const props = receipt.snapshot;
    const [result] = await asDb(tx)
      .update(receipts)
      .set({
        status: props.status,
        postedAt: props.postedAt,
        postedBy: props.postedBy,
        updatedAt: props.updatedAt,
        updatedBy: props.updatedBy,
        version: props.version,
      })
      .where(
        and(
          eq(receipts.companyId, props.companyId),
          eq(receipts.id, props.id),
          eq(receipts.version, props.version - 1),
        ),
      );
    return result.affectedRows > 0;
  }

  async lockById(tx: Tx, companyId: string, id: string): Promise<Receipt | null> {
    const rows = await asDb(tx)
      .select()
      .from(receipts)
      .where(and(eq(receipts.companyId, companyId), eq(receipts.id, id)))
      .limit(1)
      .for('update');
    const row = rows[0];
    return row ? toReceipt(row) : null;
  }

  async findById(tx: Tx, companyId: string, id: string): Promise<ReceiptDetailRow | null> {
    const db: Database = asDb(tx);
    const originals = alias(receipts, 'reversed_receipt');
    const rows = await db
      .select({
        receipt: receipts,
        customerCode: parties.code,
        customerName: parties.name,
        reversalOfDocNo: originals.docNo,
      })
      .from(receipts)
      .innerJoin(parties, eq(parties.id, receipts.customerPartyId))
      .leftJoin(originals, eq(originals.id, receipts.reversalOfId))
      .where(and(eq(receipts.companyId, companyId), eq(receipts.id, id)))
      .limit(1);
    const row = rows[0];
    if (!row) {
      return null;
    }
    const receipt = toReceipt(row.receipt);
    const currency = receipt.snapshot.currency;

    const allocationRows = await db
      .select({
        allocation: allocations,
        sourceNo: openItems.sourceNo,
        docDate: openItems.docDate,
        dueDate: openItems.dueDate,
        status: openItems.status,
      })
      .from(allocations)
      .innerJoin(openItems, eq(openItems.id, allocations.openItemId))
      .where(and(eq(allocations.companyId, companyId), eq(allocations.receiptId, id)))
      .orderBy(asc(allocations.createdAt));

    const allocationsRows: ReceiptAllocationRow[] = allocationRows.map((entry) => ({
      allocation: toAllocation(entry.allocation, currency),
      openItemSourceNo: entry.sourceNo,
      openItemDocDate: entry.docDate,
      openItemDueDate: entry.dueDate,
      openItemStatus: entry.status as OpenItemStatus,
    }));
    let allocated = Money.zero(currency);
    for (const entry of allocationsRows) {
      allocated = allocated.add(entry.allocation.snapshot.amount);
    }

    return {
      receipt,
      customerCode: row.customerCode,
      customerName: row.customerName,
      allocatedAmount: allocated,
      reversalOfDocNo: row.reversalOfDocNo,
      allocations: allocationsRows,
    };
  }

  async list(tx: Tx, companyId: string, filter: ListReceiptsFilter): Promise<ReceiptListRow[]> {
    const db: Database = asDb(tx);
    const originals = alias(receipts, 'reversed_receipt');
    const conditions: SQL[] = [eq(receipts.companyId, companyId)];
    if (filter.status) {
      conditions.push(eq(receipts.status, filter.status));
    }
    if (filter.customerPartyId) {
      conditions.push(eq(receipts.customerPartyId, filter.customerPartyId));
    }

    const rows = await db
      .select({
        receipt: receipts,
        customerCode: parties.code,
        customerName: parties.name,
        reversalOfDocNo: originals.docNo,
      })
      .from(receipts)
      .innerJoin(parties, eq(parties.id, receipts.customerPartyId))
      .leftJoin(originals, eq(originals.id, receipts.reversalOfId))
      .where(and(...conditions))
      .orderBy(desc(receipts.receiptDate), desc(receipts.createdAt))
      .limit(filter.limit);

    const ids = rows.map((row) => row.receipt.id);
    const sums = new Map<string, Money>();
    if (ids.length > 0) {
      const totals = await db
        .select({
          receiptId: allocations.receiptId,
          total: sql<string>`coalesce(sum(${allocations.amount}), 0)`,
        })
        .from(allocations)
        .where(inArray(allocations.receiptId, ids))
        .groupBy(allocations.receiptId);
      for (const total of totals) {
        if (total.receiptId !== null) {
          const row = rows.find((entry) => entry.receipt.id === total.receiptId);
          const currency = row?.receipt.currency ?? 'CNY';
          sums.set(total.receiptId, Money.fromString(String(total.total), currency));
        }
      }
    }

    return rows.map((row) => ({
      receipt: toReceipt(row.receipt),
      customerCode: row.customerCode,
      customerName: row.customerName,
      allocatedAmount: sums.get(row.receipt.id) ?? Money.zero(row.receipt.currency),
      reversalOfDocNo: row.reversalOfDocNo,
    }));
  }
}

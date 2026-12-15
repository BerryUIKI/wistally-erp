import type { Allocation, AllocationRepository } from '@wistally/domain';
import { Allocation as AllocationModel } from '@wistally/domain';
import type { Tx } from '@wistally/kernel';
import { Money } from '@wistally/kernel';
import { and, eq, sql } from 'drizzle-orm';

import { allocations } from '../schema/arap.js';
import { asDb } from './tx.js';

type AllocationRow = typeof allocations.$inferSelect;

function toAllocation(row: AllocationRow, currency: string): Allocation {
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

export class DrizzleAllocationRepository implements AllocationRepository {
  async insert(tx: Tx, allocation: Allocation): Promise<void> {
    const props = allocation.snapshot;
    await asDb(tx)
      .insert(allocations)
      .values({
        id: props.id,
        companyId: props.companyId,
        receiptId: props.ownerType === 'receipt' ? props.ownerId : null,
        paymentId: props.ownerType === 'payment' ? props.ownerId : null,
        openItemId: props.openItemId,
        amount: props.amount.toStorageString(),
        createdAt: props.createdAt,
        createdBy: props.createdBy,
      });
  }

  async findById(
    tx: Tx,
    companyId: string,
    id: string,
    currency: string,
  ): Promise<Allocation | null> {
    const rows = await asDb(tx)
      .select()
      .from(allocations)
      .where(and(eq(allocations.companyId, companyId), eq(allocations.id, id)))
      .limit(1);
    const row = rows[0];
    return row ? toAllocation(row, currency) : null;
  }

  async findByOwnerAndItem(
    tx: Tx,
    companyId: string,
    ownerType: 'receipt' | 'payment',
    ownerId: string,
    openItemId: string,
    currency: string,
  ): Promise<Allocation | null> {
    const rows = await asDb(tx)
      .select()
      .from(allocations)
      .where(
        and(
          eq(allocations.companyId, companyId),
          ownerType === 'receipt'
            ? eq(allocations.receiptId, ownerId)
            : eq(allocations.paymentId, ownerId),
          eq(allocations.openItemId, openItemId),
        ),
      )
      .limit(1);
    const row = rows[0];
    return row ? toAllocation(row, currency) : null;
  }

  async delete(tx: Tx, companyId: string, id: string): Promise<boolean> {
    const [result] = await asDb(tx)
      .delete(allocations)
      .where(and(eq(allocations.companyId, companyId), eq(allocations.id, id)));
    return result.affectedRows > 0;
  }

  async sumByReceipt(
    tx: Tx,
    companyId: string,
    receiptId: string,
    currency: string,
  ): Promise<Money> {
    const [row] = await asDb(tx)
      .select({ total: sql<string>`coalesce(sum(${allocations.amount}), 0)` })
      .from(allocations)
      .where(and(eq(allocations.companyId, companyId), eq(allocations.receiptId, receiptId)));
    return Money.fromString(String(row?.total ?? '0'), currency);
  }

  async sumByPayment(
    tx: Tx,
    companyId: string,
    paymentId: string,
    currency: string,
  ): Promise<Money> {
    const [row] = await asDb(tx)
      .select({ total: sql<string>`coalesce(sum(${allocations.amount}), 0)` })
      .from(allocations)
      .where(and(eq(allocations.companyId, companyId), eq(allocations.paymentId, paymentId)));
    return Money.fromString(String(row?.total ?? '0'), currency);
  }
}

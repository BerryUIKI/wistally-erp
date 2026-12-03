import type {
  DocumentStatus,
  ListPaymentsFilter,
  OpenItemStatus,
  Payment,
  PaymentAllocationRow,
  PaymentDetailRow,
  PaymentListRow,
  PaymentMethod,
  PaymentRepository,
} from '@wistally/domain';
import { Allocation as AllocationModel, Payment as PaymentModel } from '@wistally/domain';
import type { Tx } from '@wistally/kernel';
import { Money } from '@wistally/kernel';
import { type SQL, and, asc, desc, eq, inArray, sql } from 'drizzle-orm';
import { alias } from 'drizzle-orm/mysql-core';

import type { Database } from '../client.js';
import { allocations, openItems, payments } from '../schema/arap.js';
import { parties } from '../schema/party.js';
import { asDb } from './tx.js';

type PaymentRow = typeof payments.$inferSelect;
type AllocationRow = typeof allocations.$inferSelect;

function toPayment(row: PaymentRow): Payment {
  return PaymentModel.rehydrate({
    id: row.id,
    companyId: row.companyId,
    docNo: row.docNo,
    supplierPartyId: row.supplierPartyId,
    paymentDate: row.paymentDate,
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
    ownerType: row.paymentId !== null ? 'payment' : 'receipt',
    ownerId: (row.paymentId ?? row.receiptId) as string,
    openItemId: row.openItemId,
    amount: Money.fromString(row.amount, currency),
    createdAt: row.createdAt,
    createdBy: row.createdBy,
  });
}

export class DrizzlePaymentRepository implements PaymentRepository {
  async insert(tx: Tx, payment: Payment): Promise<void> {
    const props = payment.snapshot;
    await asDb(tx).insert(payments).values({
      id: props.id,
      companyId: props.companyId,
      docNo: props.docNo,
      supplierPartyId: props.supplierPartyId,
      paymentDate: props.paymentDate,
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

  async update(tx: Tx, payment: Payment): Promise<boolean> {
    const props = payment.snapshot;
    const [result] = await asDb(tx)
      .update(payments)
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
          eq(payments.companyId, props.companyId),
          eq(payments.id, props.id),
          eq(payments.version, props.version - 1),
        ),
      );
    return result.affectedRows > 0;
  }

  async lockById(tx: Tx, companyId: string, id: string): Promise<Payment | null> {
    const rows = await asDb(tx)
      .select()
      .from(payments)
      .where(and(eq(payments.companyId, companyId), eq(payments.id, id)))
      .limit(1)
      .for('update');
    const row = rows[0];
    return row ? toPayment(row) : null;
  }

  async findById(tx: Tx, companyId: string, id: string): Promise<PaymentDetailRow | null> {
    const db: Database = asDb(tx);
    const originals = alias(payments, 'reversed_payment');
    const rows = await db
      .select({
        payment: payments,
        supplierCode: parties.code,
        supplierName: parties.name,
        reversalOfDocNo: originals.docNo,
      })
      .from(payments)
      .innerJoin(parties, eq(parties.id, payments.supplierPartyId))
      .leftJoin(originals, eq(originals.id, payments.reversalOfId))
      .where(and(eq(payments.companyId, companyId), eq(payments.id, id)))
      .limit(1);
    const row = rows[0];
    if (!row) {
      return null;
    }
    const payment = toPayment(row.payment);
    const currency = payment.snapshot.currency;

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
      .where(and(eq(allocations.companyId, companyId), eq(allocations.paymentId, id)))
      .orderBy(asc(allocations.createdAt));

    const allocationsRows: PaymentAllocationRow[] = allocationRows.map((entry) => ({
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
      payment,
      supplierCode: row.supplierCode,
      supplierName: row.supplierName,
      allocatedAmount: allocated,
      reversalOfDocNo: row.reversalOfDocNo,
      allocations: allocationsRows,
    };
  }

  async list(tx: Tx, companyId: string, filter: ListPaymentsFilter): Promise<PaymentListRow[]> {
    const db: Database = asDb(tx);
    const originals = alias(payments, 'reversed_payment');
    const conditions: SQL[] = [eq(payments.companyId, companyId)];
    if (filter.status) {
      conditions.push(eq(payments.status, filter.status));
    }
    if (filter.supplierPartyId) {
      conditions.push(eq(payments.supplierPartyId, filter.supplierPartyId));
    }

    const rows = await db
      .select({
        payment: payments,
        supplierCode: parties.code,
        supplierName: parties.name,
        reversalOfDocNo: originals.docNo,
      })
      .from(payments)
      .innerJoin(parties, eq(parties.id, payments.supplierPartyId))
      .leftJoin(originals, eq(originals.id, payments.reversalOfId))
      .where(and(...conditions))
      .orderBy(desc(payments.paymentDate), desc(payments.createdAt))
      .limit(filter.limit);

    const ids = rows.map((row) => row.payment.id);
    const sums = new Map<string, Money>();
    if (ids.length > 0) {
      const totals = await db
        .select({
          paymentId: allocations.paymentId,
          total: sql<string>`coalesce(sum(${allocations.amount}), 0)`,
        })
        .from(allocations)
        .where(inArray(allocations.paymentId, ids))
        .groupBy(allocations.paymentId);
      for (const total of totals) {
        if (total.paymentId !== null) {
          const row = rows.find((entry) => entry.payment.id === total.paymentId);
          const currency = row?.payment.currency ?? 'CNY';
          sums.set(total.paymentId, Money.fromString(String(total.total), currency));
        }
      }
    }

    return rows.map((row) => ({
      payment: toPayment(row.payment),
      supplierCode: row.supplierCode,
      supplierName: row.supplierName,
      allocatedAmount: sums.get(row.payment.id) ?? Money.zero(row.payment.currency),
      reversalOfDocNo: row.reversalOfDocNo,
    }));
  }
}

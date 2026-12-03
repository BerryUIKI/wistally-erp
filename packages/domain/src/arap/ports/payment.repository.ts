import type { Money, Tx } from '@wistally/kernel';

import type { DocumentStatus } from '../../platform/model/document-status.js';
import type { Allocation } from '../model/allocation.js';
import type { OpenItemStatus } from '../model/open-item.js';
import type { Payment } from '../model/payment.js';

/** A payment allocation joined with the labels the detail needs. */
export interface PaymentAllocationRow {
  readonly allocation: Allocation;
  readonly openItemSourceNo: string;
  readonly openItemDocDate: string;
  readonly openItemDueDate: string;
  readonly openItemStatus: OpenItemStatus;
}

/** A payment joined with the labels a list or detail needs. */
export interface PaymentListRow {
  readonly payment: Payment;
  readonly supplierCode: string;
  readonly supplierName: string;
  readonly allocatedAmount: Money;
  /** The payment this one reverses, if it is a reversal. */
  readonly reversalOfDocNo: string | null;
}

export interface PaymentDetailRow extends PaymentListRow {
  readonly allocations: readonly PaymentAllocationRow[];
}

export interface ListPaymentsFilter {
  readonly status?: DocumentStatus | undefined;
  readonly supplierPartyId?: string | undefined;
  readonly limit: number;
}

export interface PaymentRepository {
  insert(tx: Tx, payment: Payment): Promise<void>;

  /** Version-guarded header write; the amount and party never change. */
  update(tx: Tx, payment: Payment): Promise<boolean>;

  /** Locks the header so concurrent allocations serialise. */
  lockById(tx: Tx, companyId: string, id: string): Promise<Payment | null>;

  findById(tx: Tx, companyId: string, id: string): Promise<PaymentDetailRow | null>;
  list(tx: Tx, companyId: string, filter: ListPaymentsFilter): Promise<PaymentListRow[]>;
}

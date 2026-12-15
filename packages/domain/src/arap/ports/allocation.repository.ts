import type { Money, Tx } from '@wistally/kernel';

import type { Allocation, AllocationOwnerType } from '../model/allocation.js';

export interface AllocationRepository {
  insert(tx: Tx, allocation: Allocation): Promise<void>;

  /** `currency` comes from the owning document; allocation rows store no currency. */
  findById(tx: Tx, companyId: string, id: string, currency: string): Promise<Allocation | null>;

  /** One document may allocate to an open item only once. */
  findByOwnerAndItem(
    tx: Tx,
    companyId: string,
    ownerType: AllocationOwnerType,
    ownerId: string,
    openItemId: string,
    currency: string,
  ): Promise<Allocation | null>;

  /** Un-allocation is a hard delete; the open item is restored by the caller. */
  delete(tx: Tx, companyId: string, id: string): Promise<boolean>;

  /** What has already been allocated out of one document. */
  sumByReceipt(tx: Tx, companyId: string, receiptId: string, currency: string): Promise<Money>;

  sumByPayment(tx: Tx, companyId: string, paymentId: string, currency: string): Promise<Money>;
}

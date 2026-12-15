import type { Money, Tx } from '@wistally/kernel';

import type { DocumentStatus } from '../../platform/model/document-status.js';
import type { Allocation } from '../model/allocation.js';
import type { OpenItemStatus } from '../model/open-item.js';
import type { Receipt } from '../model/receipt.js';

/** A receipt allocation joined with the labels the detail needs. */
export interface ReceiptAllocationRow {
  readonly allocation: Allocation;
  readonly openItemSourceNo: string;
  readonly openItemDocDate: string;
  readonly openItemDueDate: string;
  readonly openItemStatus: OpenItemStatus;
}

/** A receipt joined with the labels a list or detail needs. */
export interface ReceiptListRow {
  readonly receipt: Receipt;
  readonly customerCode: string;
  readonly customerName: string;
  readonly allocatedAmount: Money;
  /** The receipt this one reverses, if it is a reversal. */
  readonly reversalOfDocNo: string | null;
}

export interface ReceiptDetailRow extends ReceiptListRow {
  readonly allocations: readonly ReceiptAllocationRow[];
}

export interface ListReceiptsFilter {
  readonly status?: DocumentStatus | undefined;
  readonly customerPartyId?: string | undefined;
  readonly limit: number;
}

export interface ReceiptRepository {
  insert(tx: Tx, receipt: Receipt): Promise<void>;

  /** Version-guarded header write; the amount and party never change. */
  update(tx: Tx, receipt: Receipt): Promise<boolean>;

  /** Locks the header so concurrent allocations serialise. */
  lockById(tx: Tx, companyId: string, id: string): Promise<Receipt | null>;

  findById(tx: Tx, companyId: string, id: string): Promise<ReceiptDetailRow | null>;
  list(tx: Tx, companyId: string, filter: ListReceiptsFilter): Promise<ReceiptListRow[]>;
}

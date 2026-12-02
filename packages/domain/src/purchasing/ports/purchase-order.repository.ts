import type { Tx } from '@wistally/kernel';

import type { DocumentStatus } from '../../platform/model/document-status.js';
import type { PurchaseOrder, PurchaseOrderLineProps } from '../model/purchase-order.js';

export interface PurchaseOrderLineRow {
  readonly line: PurchaseOrderLineProps;
  readonly itemSku: string;
  readonly itemName: string;
  readonly baseUomCode: string;
}

/** A purchase order joined with the labels a list or detail needs. */
export interface PurchaseOrderListRow {
  readonly order: PurchaseOrder;
  readonly supplierCode: string;
  readonly supplierName: string;
  readonly warehouseCode: string;
  readonly warehouseName: string;
  readonly lines: readonly PurchaseOrderLineRow[];
}

export interface ListPurchaseOrdersFilter {
  readonly status?: DocumentStatus | undefined;
  readonly supplierPartyId?: string | undefined;
  readonly search?: string | undefined;
  readonly limit: number;
}

export interface PurchaseOrderRepository {
  insert(tx: Tx, order: PurchaseOrder): Promise<void>;

  /** Version-guarded header write plus an in-place update of the existing lines. */
  update(tx: Tx, order: PurchaseOrder): Promise<boolean>;

  /**
   * Version-guarded header write plus a full line replacement.
   *
   * Only a draft may be edited, so no goods receipt can reference the lines
   * being replaced.
   */
  replaceDraft(tx: Tx, order: PurchaseOrder): Promise<boolean>;

  /**
   * Locks the order header and returns it with its lines.
   *
   * Receipts against one order take this lock before touching stock, so two
   * concurrent postings see each other's `receivedQuantity` and the second one
   * cannot over-receive.
   */
  lockById(tx: Tx, companyId: string, id: string): Promise<PurchaseOrder | null>;

  findById(tx: Tx, companyId: string, id: string): Promise<PurchaseOrderListRow | null>;
  list(
    tx: Tx,
    companyId: string,
    filter: ListPurchaseOrdersFilter,
  ): Promise<PurchaseOrderListRow[]>;
}

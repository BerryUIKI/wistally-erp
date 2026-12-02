import type { Tx } from '@wistally/kernel';

import type { DocumentStatus } from '../../platform/model/document-status.js';
import type { SalesOrder, SalesOrderLineProps } from '../model/sales-order.js';

export interface SalesOrderLineRow {
  readonly line: SalesOrderLineProps;
  readonly itemSku: string;
  readonly itemName: string;
  readonly baseUomCode: string;
}

/** A sales order joined with the labels a list or detail needs. */
export interface SalesOrderListRow {
  readonly order: SalesOrder;
  readonly customerCode: string;
  readonly customerName: string;
  readonly warehouseCode: string;
  readonly warehouseName: string;
  readonly lines: readonly SalesOrderLineRow[];
}

export interface ListSalesOrdersFilter {
  readonly status?: DocumentStatus | undefined;
  readonly customerPartyId?: string | undefined;
  readonly search?: string | undefined;
  readonly limit: number;
}

export interface SalesOrderRepository {
  insert(tx: Tx, order: SalesOrder): Promise<void>;

  /** Version-guarded header write plus an in-place update of the existing lines. */
  update(tx: Tx, order: SalesOrder): Promise<boolean>;

  /**
   * Version-guarded header write plus a full line replacement.
   *
   * Only a draft may be edited, so no delivery can reference the lines being
   * replaced.
   */
  replaceDraft(tx: Tx, order: SalesOrder): Promise<boolean>;

  /**
   * Locks the order header and returns it with its lines.
   *
   * Deliveries against one order take this lock before touching stock, so two
   * concurrent postings see each other's `deliveredQuantity` and the second
   * one cannot over-deliver.
   */
  lockById(tx: Tx, companyId: string, id: string): Promise<SalesOrder | null>;

  findById(tx: Tx, companyId: string, id: string): Promise<SalesOrderListRow | null>;
  list(tx: Tx, companyId: string, filter: ListSalesOrdersFilter): Promise<SalesOrderListRow[]>;
}

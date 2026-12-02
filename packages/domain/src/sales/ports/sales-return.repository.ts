import type { Tx } from '@wistally/kernel';

import type { DocumentStatus } from '../../platform/model/document-status.js';
import type { SalesReturn, SalesReturnLineProps } from '../model/sales-return.js';

export interface SalesReturnLineRow {
  readonly line: SalesReturnLineProps;
  readonly itemSku: string;
  readonly itemName: string;
  readonly baseUomCode: string;
}

/** A sales return joined with the labels a list or detail needs. */
export interface SalesReturnListRow {
  readonly salesReturn: SalesReturn;
  readonly deliveryDocNo: string;
  readonly orderDocNo: string;
  readonly customerCode: string;
  readonly customerName: string;
  readonly warehouseCode: string;
  readonly warehouseName: string;
  readonly lines: readonly SalesReturnLineRow[];
}

export interface ListSalesReturnsFilter {
  readonly status?: DocumentStatus | undefined;
  readonly deliveryId?: string | undefined;
  readonly customerPartyId?: string | undefined;
  readonly limit: number;
}

export interface SalesReturnRepository {
  insert(tx: Tx, salesReturn: SalesReturn): Promise<void>;

  /** Version-guarded header write; the lines never change after creation. */
  update(tx: Tx, salesReturn: SalesReturn): Promise<boolean>;

  findById(tx: Tx, companyId: string, id: string): Promise<SalesReturnListRow | null>;
  list(tx: Tx, companyId: string, filter: ListSalesReturnsFilter): Promise<SalesReturnListRow[]>;
}

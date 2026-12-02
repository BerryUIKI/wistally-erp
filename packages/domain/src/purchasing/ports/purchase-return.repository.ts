import type { Tx } from '@wistally/kernel';

import type { DocumentStatus } from '../../platform/model/document-status.js';
import type { PurchaseReturn, PurchaseReturnLineProps } from '../model/purchase-return.js';

export interface PurchaseReturnLineRow {
  readonly line: PurchaseReturnLineProps;
  readonly itemSku: string;
  readonly itemName: string;
  readonly baseUomCode: string;
}

/** A purchase return joined with the labels a list or detail needs. */
export interface PurchaseReturnListRow {
  readonly purchaseReturn: PurchaseReturn;
  readonly supplierCode: string;
  readonly supplierName: string;
  readonly warehouseCode: string;
  readonly warehouseName: string;
  readonly receiptDocNo: string;
  readonly lines: readonly PurchaseReturnLineRow[];
}

export interface ListPurchaseReturnsFilter {
  readonly status?: DocumentStatus | undefined;
  readonly goodsReceiptId?: string | undefined;
  readonly supplierPartyId?: string | undefined;
  readonly limit: number;
}

export interface PurchaseReturnRepository {
  insert(tx: Tx, purchaseReturn: PurchaseReturn): Promise<void>;

  /** Version-guarded header write; lines never change after creation. */
  update(tx: Tx, purchaseReturn: PurchaseReturn): Promise<boolean>;

  findById(tx: Tx, companyId: string, id: string): Promise<PurchaseReturnListRow | null>;
  list(
    tx: Tx,
    companyId: string,
    filter: ListPurchaseReturnsFilter,
  ): Promise<PurchaseReturnListRow[]>;
}

import type { Tx } from '@wistally/kernel';

import type { DocumentStatus } from '../model/document-status.js';
import type { GoodsReceipt, GoodsReceiptLineProps } from '../model/goods-receipt.js';

export interface GoodsReceiptLineRow {
  readonly line: GoodsReceiptLineProps;
  readonly itemSku: string;
  readonly itemName: string;
  readonly baseUomCode: string;
}

/** A goods receipt joined with the labels a list or detail needs. */
export interface GoodsReceiptListRow {
  readonly receipt: GoodsReceipt;
  readonly supplierCode: string;
  readonly supplierName: string;
  readonly warehouseCode: string;
  readonly warehouseName: string;
  readonly orderDocNo: string;
  readonly lines: readonly GoodsReceiptLineRow[];
}

export interface ListGoodsReceiptsFilter {
  readonly status?: DocumentStatus | undefined;
  readonly purchaseOrderId?: string | undefined;
  readonly limit: number;
}

export interface GoodsReceiptRepository {
  insert(tx: Tx, receipt: GoodsReceipt): Promise<void>;

  /** Version-guarded status/posting update of the header. */
  update(tx: Tx, receipt: GoodsReceipt): Promise<boolean>;

  findById(tx: Tx, companyId: string, id: string): Promise<GoodsReceiptListRow | null>;
  list(tx: Tx, companyId: string, filter: ListGoodsReceiptsFilter): Promise<GoodsReceiptListRow[]>;
}

import type { Tx } from '@wistally/kernel';

import type { DocumentStatus } from '../../platform/model/document-status.js';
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
  /** The document this one reverses, if it is a reversal. */
  readonly reversalOfDocNo: string | null;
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

  /**
   * Locks the receipt header and returns it with its lines.
   *
   * Invoices against one receipt take this lock before writing anything, so two
   * concurrent invoices see each other's `invoicedQuantity` and the second one
   * cannot over-invoice.
   */
  lockById(tx: Tx, companyId: string, id: string): Promise<GoodsReceipt | null>;

  /** Version-guarded write of the lines' invoiced quantities. */
  updateInvoiced(tx: Tx, receipt: GoodsReceipt): Promise<boolean>;

  /** Version-guarded write of the lines' returned quantities. */
  updateReturned(tx: Tx, receipt: GoodsReceipt): Promise<boolean>;

  findById(tx: Tx, companyId: string, id: string): Promise<GoodsReceiptListRow | null>;
  list(tx: Tx, companyId: string, filter: ListGoodsReceiptsFilter): Promise<GoodsReceiptListRow[]>;
}

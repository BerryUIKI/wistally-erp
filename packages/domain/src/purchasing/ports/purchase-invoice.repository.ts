import type { Tx } from '@wistally/kernel';

import type { DocumentStatus } from '../../platform/model/document-status.js';
import type { PurchaseInvoice, PurchaseInvoiceLineProps } from '../model/purchase-invoice.js';

export interface PurchaseInvoiceLineRow {
  readonly line: PurchaseInvoiceLineProps;
  readonly itemSku: string;
  readonly itemName: string;
  readonly baseUomCode: string;
}

/** A purchase invoice joined with the labels a list or detail needs. */
export interface PurchaseInvoiceListRow {
  readonly invoice: PurchaseInvoice;
  readonly supplierCode: string;
  readonly supplierName: string;
  readonly receiptDocNo: string;
  /** The document this one reverses, if it is a reversal. */
  readonly reversalOfDocNo: string | null;
  readonly lines: readonly PurchaseInvoiceLineRow[];
}

export interface ListPurchaseInvoicesFilter {
  readonly status?: DocumentStatus | undefined;
  readonly goodsReceiptId?: string | undefined;
  readonly supplierPartyId?: string | undefined;
  readonly limit: number;
}

export interface PurchaseInvoiceRepository {
  insert(tx: Tx, invoice: PurchaseInvoice): Promise<void>;

  /** Version-guarded header write; lines never change after creation. */
  update(tx: Tx, invoice: PurchaseInvoice): Promise<boolean>;

  findById(tx: Tx, companyId: string, id: string): Promise<PurchaseInvoiceListRow | null>;
  list(
    tx: Tx,
    companyId: string,
    filter: ListPurchaseInvoicesFilter,
  ): Promise<PurchaseInvoiceListRow[]>;
}

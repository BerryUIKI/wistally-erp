import type { Tx } from '@wistally/kernel';

import type { DocumentStatus } from '../../platform/model/document-status.js';
import type { SalesInvoice, SalesInvoiceLineProps } from '../model/sales-invoice.js';

export interface SalesInvoiceLineRow {
  readonly line: SalesInvoiceLineProps;
  readonly itemSku: string;
  readonly itemName: string;
  readonly baseUomCode: string;
}

/** A sales invoice joined with the labels a list or detail needs. */
export interface SalesInvoiceListRow {
  readonly invoice: SalesInvoice;
  readonly deliveryDocNo: string;
  readonly orderDocNo: string;
  readonly customerCode: string;
  readonly customerName: string;
  /** The document this one reverses, if it is a reversal. */
  readonly reversalOfDocNo: string | null;
  readonly lines: readonly SalesInvoiceLineRow[];
}

export interface ListSalesInvoicesFilter {
  readonly status?: DocumentStatus | undefined;
  readonly deliveryId?: string | undefined;
  readonly customerPartyId?: string | undefined;
  readonly limit: number;
}

export interface SalesInvoiceRepository {
  insert(tx: Tx, invoice: SalesInvoice): Promise<void>;

  /** Version-guarded header write; lines never change after creation. */
  update(tx: Tx, invoice: SalesInvoice): Promise<boolean>;

  findById(tx: Tx, companyId: string, id: string): Promise<SalesInvoiceListRow | null>;
  list(tx: Tx, companyId: string, filter: ListSalesInvoicesFilter): Promise<SalesInvoiceListRow[]>;
}

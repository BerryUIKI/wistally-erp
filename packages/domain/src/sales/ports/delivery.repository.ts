import type { Tx } from '@wistally/kernel';

import type { DocumentStatus } from '../../platform/model/document-status.js';
import type { Delivery, DeliveryLineProps } from '../model/delivery.js';

export interface DeliveryLineRow {
  readonly line: DeliveryLineProps;
  readonly itemSku: string;
  readonly itemName: string;
  readonly baseUomCode: string;
}

/** A delivery joined with the labels a list or detail needs. */
export interface DeliveryListRow {
  readonly delivery: Delivery;
  readonly orderDocNo: string;
  readonly customerCode: string;
  readonly customerName: string;
  readonly warehouseCode: string;
  readonly warehouseName: string;
  /** The document this one reverses, if it is a reversal. */
  readonly reversalOfDocNo: string | null;
  readonly lines: readonly DeliveryLineRow[];
}

export interface ListDeliveriesFilter {
  readonly status?: DocumentStatus | undefined;
  readonly salesOrderId?: string | undefined;
  readonly customerPartyId?: string | undefined;
  readonly limit: number;
}

export interface DeliveryRepository {
  insert(tx: Tx, delivery: Delivery): Promise<void>;

  /** Version-guarded header write; lines change when the cost or invoicing does. */
  update(tx: Tx, delivery: Delivery): Promise<boolean>;

  /** Locks the delivery header; invoicing re-checks the cumulative quantities under it. */
  lockById(tx: Tx, companyId: string, id: string): Promise<Delivery | null>;

  findById(tx: Tx, companyId: string, id: string): Promise<DeliveryListRow | null>;
  list(tx: Tx, companyId: string, filter: ListDeliveriesFilter): Promise<DeliveryListRow[]>;
}

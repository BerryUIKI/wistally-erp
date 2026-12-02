import type { Tx } from '@wistally/kernel';

import type {
  OpenItem,
  OpenItemSourceType,
  OpenItemStatus,
  OpenItemType,
} from '../model/open-item.js';

/** An open item joined with the party labels a list needs. */
export interface OpenItemListRow {
  readonly item: OpenItem;
  readonly partyCode: string;
  readonly partyName: string;
}

export interface ListOpenItemsFilter {
  readonly type?: OpenItemType | undefined;
  readonly partyId?: string | undefined;
  readonly status?: OpenItemStatus | undefined;
  /** Oldest due date first. */
  readonly limit: number;
}

export interface OpenItemRepository {
  insert(tx: Tx, item: OpenItem): Promise<void>;
  findById(tx: Tx, companyId: string, id: string): Promise<OpenItem | null>;
  findBySource(
    tx: Tx,
    companyId: string,
    sourceType: OpenItemSourceType,
    sourceId: string,
  ): Promise<OpenItem | null>;
  list(tx: Tx, companyId: string, filter: ListOpenItemsFilter): Promise<OpenItemListRow[]>;

  /**
   * Removes the item a reversed document opened.
   *
   * Only legal before anything settled against it, which the caller checks.
   */
  deleteBySource(
    tx: Tx,
    companyId: string,
    sourceType: OpenItemSourceType,
    sourceId: string,
  ): Promise<boolean>;
}

import type { Money, Tx } from '@wistally/kernel';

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

/**
 * One party's open balance split into aging buckets.
 *
 * Amounts are six-decimal storage strings; the report adds them up with the
 * Money value object so rounding never happens in SQL.
 */
export interface AgingPartyRow {
  readonly partyId: string;
  readonly partyCode: string;
  readonly partyName: string;
  readonly notDue: string;
  readonly due1to30: string;
  readonly due31to60: string;
  readonly due61to90: string;
  readonly over90: string;
  readonly total: string;
}

export interface ListOpenItemsFilter {
  readonly type?: OpenItemType | undefined;
  readonly partyId?: string | undefined;
  readonly status?: OpenItemStatus | undefined;
  /** Excludes settled and written-off items, which is what allocation needs. */
  readonly unsettledOnly?: boolean | undefined;
  /** Oldest due date first. */
  readonly limit: number;
}

export interface OpenItemRepository {
  insert(tx: Tx, item: OpenItem): Promise<void>;

  /** Version-guarded write of the settled and remaining amounts. */
  update(tx: Tx, item: OpenItem): Promise<boolean>;

  /** Locks the item; allocations re-check the remaining amount under it. */
  lockById(tx: Tx, companyId: string, id: string): Promise<OpenItem | null>;

  findById(tx: Tx, companyId: string, id: string): Promise<OpenItem | null>;
  findBySource(
    tx: Tx,
    companyId: string,
    sourceType: OpenItemSourceType,
    sourceId: string,
  ): Promise<OpenItem | null>;
  list(tx: Tx, companyId: string, filter: ListOpenItemsFilter): Promise<OpenItemListRow[]>;

  /**
   * Unsettled items grouped by party and aging bucket, aggregated in SQL.
   *
   * Aging must stay cheap when a company has hundreds of thousands of open
   * items, so it never pulls the rows into memory to bucket them.
   */
  listAging(
    tx: Tx,
    companyId: string,
    type: OpenItemType,
    asOf: string,
    currency: string,
    limit: number,
  ): Promise<AgingPartyRow[]>;

  /**
   * Sums what is still owed to or by a party, in one currency.
   *
   * The credit check reads this for receivables: it is the exposure the sales
   * order would add to.
   */
  sumOutstanding(
    tx: Tx,
    companyId: string,
    partyId: string,
    type: OpenItemType,
    currency: string,
  ): Promise<Money>;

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

import type {
  AuditLogRepository,
  DocumentSequenceRepository,
  JournalEntryRepository,
  LedgerRepository,
  PeriodRepository,
} from '@wistally/domain';
import type { IdGenerator, Result, Tx } from '@wistally/kernel';
import { failWith, ok } from '@wistally/kernel';

import { type ReversePostedEntryDeps, reversePostedEntry } from './journals.js';

export interface ReverseBySourceInput {
  readonly companyId: string;
  readonly sourceType: string;
  readonly sourceId: string;
  readonly sourceEvent: string;
  readonly entryDate: string;
  readonly reason: string | null;
  readonly actorId: string;
  readonly ip: string | null;
  readonly now: Date;
}

/**
 * Reverses posted journal entries for documents.
 *
 * A document reversal has to write its own stock and payable rows and the
 * reversing entry in the same transaction, so it cannot call the journal
 * use case (transactions do not nest). This service holds the dependencies and
 * runs the shared helper on the caller's `tx`.
 */
export class JournalReverser {
  private readonly deps: ReversePostedEntryDeps;

  constructor(
    journals: JournalEntryRepository,
    periods: PeriodRepository,
    sequences: DocumentSequenceRepository,
    ledger: LedgerRepository,
    audit: AuditLogRepository,
    ids: IdGenerator,
  ) {
    this.deps = { journals, periods, sequences, ledger, audit, ids };
  }

  /** Reverses the entry a document posted, identified by its source. */
  async reverseBySource(tx: Tx, input: ReverseBySourceInput): Promise<Result<string>> {
    const entryId = await this.deps.journals.findIdBySource(
      tx,
      input.companyId,
      input.sourceType,
      input.sourceId,
      input.sourceEvent,
    );
    if (!entryId) {
      return failWith(
        'ACCOUNTING.JOURNAL_ENTRY_NOT_FOUND',
        'That document has no journal entry to reverse',
        { sourceType: input.sourceType, sourceId: input.sourceId },
      );
    }
    const reversed = await reversePostedEntry(tx, this.deps, {
      companyId: input.companyId,
      entryId,
      entryDate: input.entryDate,
      reason: input.reason,
      actorId: input.actorId,
      ip: input.ip,
      now: input.now,
    });
    if (!reversed.ok) {
      return reversed;
    }
    return ok(reversed.value.id);
  }
}

import type { Result } from '@wistally/kernel';
import { failWith, ok } from '@wistally/kernel';

/**
 * The one document state machine of `docs/03 §2`.
 *
 * Every document type shares it rather than inventing its own. `submitted` is
 * part of the model even where a company may later disable the approval step,
 * so adding that setting does not change the states.
 */
export const DOCUMENT_STATUSES = [
  'draft',
  'submitted',
  'approved',
  'posted',
  'cancelled',
  'reversed',
] as const;

export type DocumentStatus = (typeof DOCUMENT_STATUSES)[number];

const TRANSITIONS: Readonly<Record<DocumentStatus, readonly DocumentStatus[]>> = {
  draft: ['submitted', 'cancelled'],
  submitted: ['approved', 'cancelled'],
  approved: ['posted', 'cancelled'],
  posted: ['reversed'],
  cancelled: [],
  reversed: [],
};

export function canTransition(from: DocumentStatus, to: DocumentStatus): boolean {
  return TRANSITIONS[from].includes(to);
}

/** The header fields a status action writes. */
export interface TransitionOutcome {
  readonly status: DocumentStatus;
  readonly updatedAt: Date;
  readonly updatedBy: string;
  readonly version: number;
}

export interface DocumentHeaderState {
  readonly status: DocumentStatus;
  readonly version: number;
}

/**
 * Applies one transition, or explains why it is not allowed.
 *
 * `entity` only shapes the message; every refusal carries the same stable code
 * so the frontend can reload the document and show its real state. The prefix
 * keeps the code in the calling context's namespace.
 */
export function requireTransition(
  header: DocumentHeaderState,
  to: DocumentStatus,
  input: { readonly actorId: string; readonly now: Date },
  entity: string,
  codePrefix = 'PURCHASING',
): Result<TransitionOutcome> {
  if (!canTransition(header.status, to)) {
    return failWith(
      `${codePrefix}.INVALID_STATE`,
      `A ${entity} in ${header.status} cannot become ${to}`,
      { from: header.status, to },
    );
  }
  return ok({
    status: to,
    updatedAt: input.now,
    updatedBy: input.actorId,
    version: header.version + 1,
  });
}

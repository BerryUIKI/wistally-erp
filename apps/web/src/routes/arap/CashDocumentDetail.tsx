import { useQuery } from '@tanstack/react-query';
import type { OpenItemView, SuggestedAllocationView } from '@wistally/contracts';
import { useState } from 'react';

import { DocumentStatusBadge } from '../../components/DocumentStatusBadge';
import { ApiError, apiFetch } from '../../lib/api';
import { formatDateTime, formatMoney, trimZeros } from '../../lib/format';
import {
  CASH_DIRECTIONS,
  type CashDirection,
  type CashDocumentView,
  toCashRow,
} from './cash-document-config';

type Action = 'submit' | 'approve' | 'post' | 'cancel' | 'reverse';

const buttonClass = 'rounded-md px-3 py-1.5 text-xs font-semibold disabled:opacity-60';
const primaryClass = `${buttonClass} bg-brand-600 text-white hover:bg-brand-700`;
const successClass = `${buttonClass} bg-emerald-600 text-white hover:bg-emerald-700`;
const plainClass = `${buttonClass} border border-slate-200 font-medium text-slate-700 hover:bg-slate-50`;

export interface CashDocumentDetailProps {
  readonly direction: CashDirection;
  readonly document: CashDocumentView;
  readonly canCreate: boolean;
  readonly canPost: boolean;
  readonly onUpdated: (updated: CashDocumentView, message: string) => void;
  readonly onClose: () => void;
}

export function CashDocumentDetail({
  direction,
  document,
  canCreate,
  canPost,
  onUpdated,
  onClose,
}: CashDocumentDetailProps) {
  const config = CASH_DIRECTIONS[direction];
  const row = toCashRow(document);
  const [busy, setBusy] = useState<Action | null>(null);
  const [error, setError] = useState<string | null>(null);

  /** A successful action anywhere in the panel clears an older failure. */
  const publish = (updated: CashDocumentView, message: string) => {
    setError(null);
    onUpdated(updated, message);
  };

  const act = async (action: Action) => {
    setError(null);
    setBusy(action);
    try {
      const updated = await apiFetch<CashDocumentView>(`${config.path}/${row.id}/${action}`, {
        method: 'POST',
        ...(action === 'reverse' ? { body: JSON.stringify({}) } : {}),
      });
      const messages: Record<Action, string> = {
        submit: `${updated.docNo} is submitted and waiting for approval.`,
        approve: `${updated.docNo} is approved and ready to post.`,
        post:
          direction === 'receipt'
            ? `${updated.docNo} posted: bank or cash was debited and the receivable credited. Allocate it to settle invoices.`
            : `${updated.docNo} posted: the payable was debited and bank or cash credited. Allocate it to settle bills.`,
        cancel: `${updated.docNo} is cancelled.`,
        reverse: `${updated.docNo} opened as a reversal of ${row.docNo}; submit, approve and post it to reverse the money.`,
      };
      publish(updated, messages[action]);
    } catch (caught) {
      setError(caught instanceof ApiError ? caught.message : `Failed to change the ${config.noun}`);
    } finally {
      setBusy(null);
    }
  };

  return (
    <section className="overflow-hidden rounded-xl border border-slate-200 bg-white">
      <header className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 px-5 py-4">
        <div>
          <h2 className="flex items-center gap-2 text-sm font-semibold text-slate-900">
            {row.docNo}
            <DocumentStatusBadge status={row.status} />
          </h2>
          <p className="mt-0.5 text-xs text-slate-500">
            {row.partyCode} · {row.partyName} · {row.date} · {row.method}
            {row.reversalOfDocNo ? ` · reversal of ${row.reversalOfDocNo}` : ''}
            {document.postedAt ? ` · posted ${formatDateTime(document.postedAt)}` : ''}
          </p>
        </div>
        <div className="flex items-center gap-3">
          {row.status === 'draft' && canCreate ? (
            <button
              type="button"
              onClick={() => void act('submit')}
              disabled={busy !== null}
              className={primaryClass}
            >
              {busy === 'submit' ? 'Submitting…' : 'Submit'}
            </button>
          ) : null}
          {row.status === 'submitted' && canPost ? (
            <button
              type="button"
              onClick={() => void act('approve')}
              disabled={busy !== null}
              className={primaryClass}
            >
              {busy === 'approve' ? 'Approving…' : 'Approve'}
            </button>
          ) : null}
          {row.status === 'approved' && canPost ? (
            <button
              type="button"
              onClick={() => void act('post')}
              disabled={busy !== null}
              className={successClass}
            >
              {busy === 'post' ? 'Posting…' : 'Post'}
            </button>
          ) : null}
          {row.status === 'posted' && canPost ? (
            <button
              type="button"
              onClick={() => void act('reverse')}
              disabled={busy !== null}
              className={plainClass}
            >
              {busy === 'reverse' ? 'Opening…' : 'Reverse'}
            </button>
          ) : null}
          {(row.status === 'draft' || row.status === 'submitted' || row.status === 'approved') &&
          canCreate ? (
            <button
              type="button"
              onClick={() => void act('cancel')}
              disabled={busy !== null}
              className={plainClass}
            >
              Cancel document
            </button>
          ) : null}
          <button
            type="button"
            onClick={onClose}
            className="text-sm font-medium text-slate-500 hover:text-slate-700"
          >
            Close
          </button>
        </div>
      </header>

      {error ? (
        <p
          className="border-b border-red-100 bg-red-50 px-5 py-2 text-sm text-red-700"
          role="alert"
        >
          {error}
        </p>
      ) : null}

      <div className="grid gap-4 border-b border-slate-100 px-5 py-4 sm:grid-cols-3">
        <div>
          <p className="text-xs uppercase tracking-wide text-slate-500">Amount</p>
          <p className="font-mono text-lg text-slate-900">{formatMoney(row.amount)}</p>
        </div>
        <div>
          <p className="text-xs uppercase tracking-wide text-slate-500">Allocated</p>
          <p className="font-mono text-lg text-slate-900">{formatMoney(row.allocatedAmount)}</p>
        </div>
        <div>
          <p className="text-xs uppercase tracking-wide text-slate-500">Unallocated</p>
          <p className="font-mono text-lg text-slate-900">{formatMoney(row.unallocatedAmount)}</p>
        </div>
      </div>

      {document.allocations.length > 0 ? (
        <table className="w-full text-sm">
          <thead className="bg-slate-50 text-left text-xs uppercase tracking-wide text-slate-500">
            <tr>
              <th className="px-5 py-3 font-medium">Settled document</th>
              <th className="px-5 py-3 font-medium">Invoice date</th>
              <th className="px-5 py-3 font-medium">Due</th>
              <th className="px-5 py-3 text-right font-medium">Amount</th>
              <th className="px-5 py-3 font-medium" />
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {document.allocations.map((allocation) => (
              <tr key={allocation.id}>
                <td className="px-5 py-3 font-mono text-slate-900">{allocation.sourceNo}</td>
                <td className="px-5 py-3 text-slate-600">{allocation.docDate}</td>
                <td className="px-5 py-3 text-slate-600">{allocation.dueDate}</td>
                <td className="px-5 py-3 text-right font-mono text-slate-900">
                  {formatMoney(allocation.amount)}
                </td>
                <td className="px-5 py-3 text-right">
                  {row.status === 'posted' && canPost ? (
                    <UnallocateButton
                      direction={direction}
                      documentId={row.id}
                      allocationId={allocation.id}
                      onUpdated={publish}
                    />
                  ) : null}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      ) : (
        <p className="px-5 py-4 text-sm text-slate-500">
          Nothing allocated yet.{' '}
          {row.status === 'posted' ? '' : 'Post the document first, then allocate it to invoices.'}
        </p>
      )}

      {row.status === 'posted' && canPost ? (
        <AllocationPanel direction={direction} document={document} onUpdated={publish} />
      ) : null}
    </section>
  );
}

function UnallocateButton({
  direction,
  documentId,
  allocationId,
  onUpdated,
}: {
  readonly direction: CashDirection;
  readonly documentId: string;
  readonly allocationId: string;
  readonly onUpdated: (updated: CashDocumentView, message: string) => void;
}) {
  const config = CASH_DIRECTIONS[direction];
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const remove = async () => {
    setBusy(true);
    setError(null);
    try {
      const updated = await apiFetch<CashDocumentView>(
        `${config.path}/${documentId}/allocations/${allocationId}`,
        { method: 'DELETE' },
      );
      onUpdated(updated, 'Allocation removed; the open item is back to what was still owed.');
    } catch (caught) {
      setError(caught instanceof ApiError ? caught.message : 'Failed to remove the allocation');
    } finally {
      setBusy(false);
    }
  };

  return (
    <span className="inline-flex items-center gap-2">
      {error ? <span className="text-xs text-red-700">{error}</span> : null}
      <button
        type="button"
        onClick={() => void remove()}
        disabled={busy}
        className="text-xs font-medium text-red-600 hover:text-red-700 disabled:opacity-60"
      >
        {busy ? 'Removing…' : 'Remove'}
      </button>
    </span>
  );
}

function AllocationPanel({
  direction,
  document,
  onUpdated,
}: {
  readonly direction: CashDirection;
  readonly document: CashDocumentView;
  readonly onUpdated: (updated: CashDocumentView, message: string) => void;
}) {
  const config = CASH_DIRECTIONS[direction];
  const row = toCashRow(document);
  const openItemType = direction === 'receipt' ? 'receivable' : 'payable';
  const [suggestions, setSuggestions] = useState<SuggestedAllocationView[] | null>(null);
  const [manualItemId, setManualItemId] = useState('');
  const [manualAmount, setManualAmount] = useState('');
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [note, setNote] = useState<string | null>(null);

  const fullyAllocated = row.unallocatedAmount === '0.000000';

  const items = useQuery({
    queryKey: ['open-items', openItemType, row.partyId, 'unsettled'],
    queryFn: () =>
      apiFetch<OpenItemView[]>(
        `/arap/open-items?type=${openItemType}&partyId=${row.partyId}&unsettled=true&limit=500`,
      ),
    enabled: !fullyAllocated,
  });

  const write = async (
    allocations: { openItemId: string; amount: string }[],
    message: string,
    busyKey: string,
  ) => {
    setBusy(busyKey);
    setError(null);
    setNote(null);
    try {
      const updated = await apiFetch<CashDocumentView>(`${config.path}/${row.id}/allocations`, {
        method: 'POST',
        body: JSON.stringify({ allocations }),
      });
      setSuggestions(null);
      setManualItemId('');
      setManualAmount('');
      onUpdated(updated, message);
    } catch (caught) {
      setError(caught instanceof ApiError ? caught.message : 'Failed to allocate');
    } finally {
      setBusy(null);
    }
  };

  const suggest = async () => {
    setBusy('suggest');
    setError(null);
    setNote(null);
    try {
      const proposed = await apiFetch<SuggestedAllocationView[]>(
        `${config.path}/${row.id}/allocation-suggestions`,
      );
      setSuggestions(proposed);
      if (proposed.length === 0) {
        setNote(
          direction === 'receipt'
            ? 'Nothing open for this customer. The unallocated amount stays as a customer credit.'
            : 'Nothing open for this supplier. The unallocated amount stays as a prepayment.',
        );
      }
    } catch (caught) {
      setError(caught instanceof ApiError ? caught.message : 'Failed to suggest allocations');
    } finally {
      setBusy(null);
    }
  };

  return (
    <div className="space-y-3 border-t border-slate-200 bg-slate-50/40 px-5 py-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h3 className="text-sm font-semibold text-slate-900">Allocation</h3>
          <p className="text-xs text-slate-500">
            {fullyAllocated
              ? 'The whole amount is allocated.'
              : `${formatMoney(row.unallocatedAmount)} is still unallocated. Suggest settles oldest first and prefers an exact match.`}
          </p>
        </div>
        <div className="flex gap-2">
          <button
            type="button"
            onClick={() => void suggest()}
            disabled={busy !== null || fullyAllocated}
            className={plainClass}
          >
            {busy === 'suggest' ? 'Suggesting…' : 'Suggest allocations'}
          </button>
        </div>
      </div>

      {error ? (
        <p className="rounded-md bg-red-50 px-3 py-2 text-sm text-red-700" role="alert">
          {error}
        </p>
      ) : null}
      {note ? <p className="rounded-md bg-white px-3 py-2 text-sm text-slate-600">{note}</p> : null}

      {suggestions && suggestions.length > 0 ? (
        <div className="overflow-hidden rounded-lg border border-slate-200 bg-white">
          <table className="w-full text-sm">
            <thead className="bg-slate-50 text-left text-xs uppercase tracking-wide text-slate-500">
              <tr>
                <th className="px-4 py-2 font-medium">Document</th>
                <th className="px-4 py-2 font-medium">Due</th>
                <th className="px-4 py-2 text-right font-medium">Remaining</th>
                <th className="px-4 py-2 text-right font-medium">Suggested</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {suggestions.map((suggestion) => (
                <tr key={suggestion.openItemId}>
                  <td className="px-4 py-2 font-mono text-slate-900">{suggestion.sourceNo}</td>
                  <td className="px-4 py-2 text-slate-600">{suggestion.dueDate}</td>
                  <td className="px-4 py-2 text-right font-mono text-slate-600">
                    {formatMoney(suggestion.remainingAmount)}
                  </td>
                  <td className="px-4 py-2 text-right font-mono text-slate-900">
                    {formatMoney(suggestion.suggestedAmount)}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          <div className="flex justify-end gap-2 border-t border-slate-100 px-4 py-3">
            <button type="button" onClick={() => setSuggestions(null)} className={plainClass}>
              Discard
            </button>
            <button
              type="button"
              onClick={() =>
                void write(
                  suggestions.map((suggestion) => ({
                    openItemId: suggestion.openItemId,
                    amount: suggestion.suggestedAmount,
                  })),
                  'Suggested allocations applied. The open items now show what is still owed.',
                  'apply',
                )
              }
              disabled={busy !== null}
              className={primaryClass}
            >
              {busy === 'apply' ? 'Allocating…' : 'Allocate these'}
            </button>
          </div>
        </div>
      ) : null}

      {!fullyAllocated ? (
        <div className="flex flex-wrap items-end gap-3">
          <label className="space-y-1">
            <span className="text-xs font-medium uppercase tracking-wide text-slate-500">
              Open item
            </span>
            <select
              aria-label="Open item"
              value={manualItemId}
              onChange={(event) => {
                setManualItemId(event.target.value);
                const chosen = (items.data ?? []).find((item) => item.id === event.target.value);
                setManualAmount(chosen ? trimZeros(chosen.remainingAmount) : '');
              }}
              className="min-w-64 rounded-md border border-slate-300 px-3 py-2 text-sm outline-none focus:border-brand-500"
            >
              <option value="">Select an open invoice</option>
              {(items.data ?? []).map((item) => (
                <option key={item.id} value={item.id}>
                  {item.sourceNo} · due {item.dueDate} · {formatMoney(item.remainingAmount)} left
                </option>
              ))}
            </select>
          </label>
          <label className="space-y-1">
            <span className="text-xs font-medium uppercase tracking-wide text-slate-500">
              Amount
            </span>
            <input
              aria-label="Allocation amount"
              value={manualAmount}
              onChange={(event) => setManualAmount(event.target.value)}
              inputMode="decimal"
              className="w-36 rounded-md border border-slate-300 px-3 py-2 font-mono text-sm outline-none focus:border-brand-500"
            />
          </label>
          <button
            type="button"
            onClick={() =>
              void write(
                [{ openItemId: manualItemId, amount: manualAmount.trim() }],
                'Allocation applied. The open item now shows what is still owed.',
                'manual',
              )
            }
            disabled={busy !== null || !manualItemId || !manualAmount.trim()}
            className={primaryClass}
          >
            {busy === 'manual' ? 'Allocating…' : 'Allocate'}
          </button>
        </div>
      ) : null}
    </div>
  );
}

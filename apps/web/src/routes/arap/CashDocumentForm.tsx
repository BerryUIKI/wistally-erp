import { useQuery } from '@tanstack/react-query';
import type { PartyView } from '@wistally/contracts';
import { type FormEvent, useState } from 'react';

import { ApiError, apiFetch } from '../../lib/api';
import { CASH_DIRECTIONS, type CashDirection, type CashDocumentView } from './cash-document-config';

const inputClass =
  'w-full rounded-md border border-slate-300 px-3 py-2 text-sm outline-none focus:border-brand-500';
const labelClass = 'text-xs font-medium uppercase tracking-wide text-slate-500';

function today(): string {
  return new Date().toISOString().slice(0, 10);
}

export interface CashDocumentFormProps {
  readonly direction: CashDirection;
  readonly onSaved: (message: string) => void;
  readonly onCancel: () => void;
}

export function CashDocumentForm({ direction, onSaved, onCancel }: CashDocumentFormProps) {
  const config = CASH_DIRECTIONS[direction];
  const [partyId, setPartyId] = useState('');
  const [date, setDate] = useState(today());
  const [method, setMethod] = useState<'bank' | 'cash'>('bank');
  const [amount, setAmount] = useState('');
  const [reference, setReference] = useState('');
  const [note, setNote] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  const parties = useQuery({
    queryKey: ['parties', config.role],
    queryFn: () => apiFetch<PartyView[]>(`/party/partners?role=${config.role}&limit=500`),
  });

  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setError(null);
    if (!partyId) {
      setError(`Choose the ${config.partyLabel.toLowerCase()} this money came from or went to.`);
      return;
    }
    setSaving(true);
    try {
      const saved = await apiFetch<CashDocumentView>(config.path, {
        method: 'POST',
        body: JSON.stringify({
          [config.partyKey]: partyId,
          [config.dateKey]: date,
          method,
          amount: amount.trim(),
          ...(reference.trim() ? { reference: reference.trim() } : {}),
          ...(note.trim() ? { note: note.trim() } : {}),
        }),
      });
      onSaved(`${saved.docNo} created as a draft ${config.noun}.`);
    } catch (caught) {
      setError(caught instanceof ApiError ? caught.message : `Failed to create the ${config.noun}`);
    } finally {
      setSaving(false);
    }
  };

  return (
    <form onSubmit={submit} className="space-y-5 rounded-xl border border-slate-200 bg-white p-6">
      <div className="flex items-center justify-between">
        <h2 className="text-lg font-semibold text-slate-900">
          New {config.noun === 'receipt' ? 'customer receipt' : 'supplier payment'}
        </h2>
        <button
          type="button"
          onClick={onCancel}
          className="text-sm font-medium text-slate-500 hover:text-slate-700"
        >
          Close
        </button>
      </div>

      <p className="text-sm text-slate-500">
        {config.noun === 'receipt'
          ? 'Posting books the money received against the receivable. Which invoices it settles is decided afterwards, on the posted document, through allocation.'
          : 'Posting books the money paid against the payable. Which bills it settles is decided afterwards, on the posted document, through allocation.'}
      </p>

      <div className="grid gap-4 sm:grid-cols-2">
        <label className="space-y-1">
          <span className={labelClass}>{config.partyLabel}</span>
          <select
            aria-label={config.partyLabel}
            value={partyId}
            onChange={(event) => setPartyId(event.target.value)}
            required
            className={inputClass}
          >
            <option value="">Select a {config.partyLabel.toLowerCase()}</option>
            {(parties.data ?? []).map((party) => (
              <option key={party.id} value={party.id}>
                {party.code} · {party.name}
              </option>
            ))}
          </select>
        </label>

        <label className="space-y-1">
          <span className={labelClass}>Date</span>
          <input
            aria-label="Date"
            type="date"
            value={date}
            onChange={(event) => setDate(event.target.value)}
            required
            className={inputClass}
          />
        </label>

        <label className="space-y-1">
          <span className={labelClass}>Method</span>
          <select
            aria-label="Method"
            value={method}
            onChange={(event) => setMethod(event.target.value === 'cash' ? 'cash' : 'bank')}
            className={inputClass}
          >
            <option value="bank">Bank</option>
            <option value="cash">Cash</option>
          </select>
        </label>

        <label className="space-y-1">
          <span className={labelClass}>Amount</span>
          <input
            aria-label="Amount"
            value={amount}
            onChange={(event) => setAmount(event.target.value)}
            inputMode="decimal"
            placeholder="0.00"
            required
            className={`${inputClass} font-mono`}
          />
        </label>

        <label className="space-y-1">
          <span className={labelClass}>Reference</span>
          <input
            aria-label="Reference"
            value={reference}
            onChange={(event) => setReference(event.target.value)}
            maxLength={100}
            placeholder="Bank slip or voucher no."
            className={inputClass}
          />
        </label>

        <label className="space-y-1">
          <span className={labelClass}>Note</span>
          <input
            aria-label="Note"
            value={note}
            onChange={(event) => setNote(event.target.value)}
            maxLength={200}
            className={inputClass}
          />
        </label>
      </div>

      {error ? (
        <p className="rounded-md bg-red-50 px-3 py-2 text-sm text-red-700" role="alert">
          {error}
        </p>
      ) : null}

      <div className="flex justify-end gap-3">
        <button
          type="button"
          onClick={onCancel}
          className="rounded-md border border-slate-200 px-4 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50"
        >
          Cancel
        </button>
        <button
          type="submit"
          disabled={saving}
          className="rounded-md bg-brand-600 px-4 py-2 text-sm font-semibold text-white hover:bg-brand-700 disabled:opacity-60"
        >
          {saving ? 'Saving…' : 'Save draft'}
        </button>
      </div>
    </form>
  );
}

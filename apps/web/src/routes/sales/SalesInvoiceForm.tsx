import type { DeliveryView, SalesInvoiceView } from '@wistally/contracts';
import { type FormEvent, useState } from 'react';

import { ApiError, apiFetch } from '../../lib/api';
import { formatMicro, parseDecimal } from '../../lib/decimal';
import { trimZeros } from '../../lib/format';

const inputClass =
  'w-full rounded-md border border-slate-300 px-3 py-2 text-sm outline-none focus:border-brand-500';
const labelClass = 'text-xs font-medium uppercase tracking-wide text-slate-500';
const MICRO = 1_000_000n;

interface LineDraft {
  quantity: string;
  unitPrice: string;
  taxRate: string;
}

function today(): string {
  return new Date().toISOString().slice(0, 10);
}

export interface SalesInvoiceFormProps {
  readonly deliveries: readonly DeliveryView[];
  readonly onSaved: (message: string) => void;
  readonly onCancel: () => void;
}

export function SalesInvoiceForm({ deliveries, onSaved, onCancel }: SalesInvoiceFormProps) {
  const [deliveryId, setDeliveryId] = useState('');
  const [invoiceDate, setInvoiceDate] = useState(today());
  const [dueDate, setDueDate] = useState('');
  const [note, setNote] = useState('');
  const [lines, setLines] = useState<Record<string, LineDraft>>({});
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  const delivery = deliveries.find((candidate) => candidate.id === deliveryId) ?? null;
  const openLines = delivery?.lines.filter((line) => line.remainingToInvoice !== '0.000000') ?? [];

  const chooseDelivery = (id: string) => {
    setDeliveryId(id);
    const chosen = deliveries.find((candidate) => candidate.id === id);
    const drafts: Record<string, LineDraft> = {};
    for (const line of chosen?.lines ?? []) {
      if (line.remainingToInvoice !== '0.000000') {
        drafts[line.id] = {
          quantity: trimZeros(line.remainingToInvoice),
          unitPrice: trimZeros(line.unitPrice),
          taxRate: trimZeros(line.taxRate),
        };
      }
    }
    setLines(drafts);
  };

  const update = (lineId: string, changes: Partial<LineDraft>) => {
    setLines((current) => ({
      ...current,
      [lineId]: { ...current[lineId], ...changes } as LineDraft,
    }));
  };

  const totals = openLines.reduce(
    (sum, line) => {
      const draft = lines[line.id];
      if (!draft) {
        return sum;
      }
      const quantity = parseDecimal(draft.quantity);
      const price = parseDecimal(draft.unitPrice);
      const rate = parseDecimal(draft.taxRate);
      if (quantity === null || price === null || rate === null) {
        return sum;
      }
      const net = (quantity * price) / MICRO;
      const tax = (net * rate) / MICRO;
      return { net: sum.net + net, tax: sum.tax + tax, total: sum.total + net + tax };
    },
    { net: 0n, tax: 0n, total: 0n },
  );

  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setError(null);

    if (!deliveryId) {
      setError('Choose the delivery this invoice covers.');
      return;
    }
    const payloadLines = openLines
      .map((line) => ({ line, draft: lines[line.id] }))
      .filter((entry) => entry.draft !== undefined)
      .map(({ line, draft }) => ({
        deliveryLineId: line.id,
        quantity: (draft as LineDraft).quantity.trim(),
        unitPrice: (draft as LineDraft).unitPrice.trim(),
        taxRate: (draft as LineDraft).taxRate.trim(),
      }))
      .filter((line) => line.quantity.length > 0 && /[1-9]/.test(line.quantity));

    if (payloadLines.length === 0) {
      setError('Enter the quantity being invoiced on at least one line.');
      return;
    }

    setSaving(true);
    try {
      const saved = await apiFetch<SalesInvoiceView>('/sales/invoices', {
        method: 'POST',
        body: JSON.stringify({
          deliveryId,
          invoiceDate,
          ...(dueDate ? { dueDate } : {}),
          ...(note.trim() ? { note: note.trim() } : {}),
          lines: payloadLines,
        }),
      });
      onSaved(`${saved.docNo} created as a draft against ${saved.deliveryDocNo}.`);
    } catch (caught) {
      setError(caught instanceof ApiError ? caught.message : 'Failed to create the invoice');
    } finally {
      setSaving(false);
    }
  };

  return (
    <form onSubmit={submit} className="space-y-5 rounded-xl border border-slate-200 bg-white p-6">
      <div className="flex items-center justify-between">
        <h2 className="text-lg font-semibold text-slate-900">New sales invoice</h2>
        <button
          type="button"
          onClick={onCancel}
          className="text-sm font-medium text-slate-500 hover:text-slate-700"
        >
          Close
        </button>
      </div>

      <p className="text-sm text-slate-500">
        An invoice draws on a posted delivery and can bill up to what is still uninvoiced. The price
        defaults to the delivery&apos;s and can be changed.
      </p>

      <div className="grid gap-4 sm:grid-cols-2">
        <label className="space-y-1 sm:col-span-2">
          <span className={labelClass}>Delivery</span>
          <select
            aria-label="Delivery"
            value={deliveryId}
            onChange={(event) => chooseDelivery(event.target.value)}
            required
            className={inputClass}
          >
            <option value="">Select a posted delivery</option>
            {deliveries.map((candidate) => (
              <option key={candidate.id} value={candidate.id}>
                {candidate.docNo} · {candidate.customerName}
              </option>
            ))}
          </select>
        </label>

        <label className="space-y-1">
          <span className={labelClass}>Invoice date</span>
          <input
            aria-label="Invoice date"
            type="date"
            value={invoiceDate}
            onChange={(event) => setInvoiceDate(event.target.value)}
            required
            className={inputClass}
          />
        </label>

        <label className="space-y-1">
          <span className={labelClass}>Due date</span>
          <input
            aria-label="Due date"
            type="date"
            value={dueDate}
            onChange={(event) => setDueDate(event.target.value)}
            className={inputClass}
          />
          <span className="text-xs text-slate-500">
            Leave blank to use the customer&apos;s terms.
          </span>
        </label>

        <label className="space-y-1 sm:col-span-2">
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

      {delivery === null ? (
        <p className="rounded-md bg-slate-50 px-3 py-2 text-sm text-slate-500">
          Choose a posted delivery to see what is still uninvoiced.
        </p>
      ) : openLines.length === 0 ? (
        <p className="rounded-md bg-slate-50 px-3 py-2 text-sm text-slate-500">
          Every line on {delivery.docNo} has already been invoiced.
        </p>
      ) : (
        <div className="space-y-3">
          <span className={labelClass}>Lines to invoice</span>
          {openLines.map((line) => {
            const draft = lines[line.id];
            if (!draft) {
              return null;
            }
            return (
              <div key={line.id} className="flex flex-wrap items-end gap-3">
                <div className="min-w-56 flex-1">
                  <p className="font-mono text-sm text-slate-900">{line.itemSku}</p>
                  <p className="text-xs text-slate-500">{line.itemName}</p>
                </div>
                <div className="w-32 space-y-1 text-right">
                  <span className={labelClass}>Uninvoiced</span>
                  <p className="py-2 font-mono text-sm text-slate-600">
                    {trimZeros(line.remainingToInvoice)} {line.baseUomCode}
                  </p>
                </div>
                <label className="w-28 space-y-1">
                  <span className={labelClass}>Quantity</span>
                  <input
                    aria-label={`Quantity ${line.id}`}
                    value={draft.quantity}
                    onChange={(event) => update(line.id, { quantity: event.target.value })}
                    inputMode="decimal"
                    className={`${inputClass} font-mono`}
                  />
                </label>
                <label className="w-32 space-y-1">
                  <span className={labelClass}>Unit price</span>
                  <input
                    aria-label={`Unit price ${line.id}`}
                    value={draft.unitPrice}
                    onChange={(event) => update(line.id, { unitPrice: event.target.value })}
                    inputMode="decimal"
                    className={`${inputClass} font-mono`}
                  />
                </label>
                <label className="w-24 space-y-1">
                  <span className={labelClass}>Tax rate</span>
                  <input
                    aria-label={`Tax rate ${line.id}`}
                    value={draft.taxRate}
                    onChange={(event) => update(line.id, { taxRate: event.target.value })}
                    inputMode="decimal"
                    className={`${inputClass} font-mono`}
                  />
                </label>
              </div>
            );
          })}
        </div>
      )}

      <div className="flex flex-wrap justify-end gap-6 border-t border-slate-100 pt-4 text-sm">
        <span className="text-slate-500">
          Net <span className="font-mono text-slate-900">{formatMicro(totals.net)}</span>
        </span>
        <span className="text-slate-500">
          Tax <span className="font-mono text-slate-900">{formatMicro(totals.tax)}</span>
        </span>
        <span className="font-medium text-slate-700">
          Gross <span className="font-mono text-slate-900">{formatMicro(totals.total)}</span>
        </span>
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
          disabled={saving || deliveryId === ''}
          className="rounded-md bg-brand-600 px-4 py-2 text-sm font-semibold text-white hover:bg-brand-700 disabled:opacity-60"
        >
          {saving ? 'Saving…' : 'Save draft'}
        </button>
      </div>
    </form>
  );
}

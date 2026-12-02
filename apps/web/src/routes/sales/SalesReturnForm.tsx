import type { DeliveryView, SalesReturnView } from '@wistally/contracts';
import { type FormEvent, useState } from 'react';

import { ApiError, apiFetch } from '../../lib/api';
import { formatMicro, parseDecimal } from '../../lib/decimal';
import { formatMoney, trimZeros } from '../../lib/format';

const inputClass =
  'w-full rounded-md border border-slate-300 px-3 py-2 text-sm outline-none focus:border-brand-500';
const labelClass = 'text-xs font-medium uppercase tracking-wide text-slate-500';
const MICRO = 1_000_000n;

function today(): string {
  return new Date().toISOString().slice(0, 10);
}

export interface SalesReturnFormProps {
  readonly deliveries: readonly DeliveryView[];
  readonly onSaved: (message: string) => void;
  readonly onCancel: () => void;
}

export function SalesReturnForm({ deliveries, onSaved, onCancel }: SalesReturnFormProps) {
  const [deliveryId, setDeliveryId] = useState('');
  const [returnDate, setReturnDate] = useState(today());
  const [note, setNote] = useState('');
  const [quantities, setQuantities] = useState<Record<string, string>>({});
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  const returnableDeliveries = deliveries.filter((delivery) =>
    delivery.lines.some((line) => line.remainingToReturn !== '0.000000'),
  );
  const delivery = deliveries.find((candidate) => candidate.id === deliveryId) ?? null;
  const returnable = delivery?.lines.filter((line) => line.remainingToReturn !== '0.000000') ?? [];

  const chooseDelivery = (id: string) => {
    setDeliveryId(id);
    const chosen = deliveries.find((candidate) => candidate.id === id);
    const defaults: Record<string, string> = {};
    for (const line of chosen?.lines ?? []) {
      if (line.remainingToReturn !== '0.000000') {
        defaults[line.id] = trimZeros(line.remainingToReturn);
      }
    }
    setQuantities(defaults);
  };

  const totals = returnable.reduce(
    (sum, line) => {
      const quantity = parseDecimal(quantities[line.id] ?? '');
      const price = parseDecimal(line.unitPrice);
      const rate = parseDecimal(line.taxRate);
      if (quantity === null || price === null || rate === null) {
        return sum;
      }
      const net = (quantity * price) / MICRO;
      const tax = (net * rate) / MICRO;
      return { net: sum.net + net, total: sum.total + net + tax };
    },
    { net: 0n, total: 0n },
  );

  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setError(null);

    if (!deliveryId) {
      setError('Choose the delivery these goods went out on.');
      return;
    }
    const lines = returnable
      .map((line) => ({
        deliveryLineId: line.id,
        quantity: (quantities[line.id] ?? '').trim(),
      }))
      .filter((line) => line.quantity.length > 0 && /[1-9]/.test(line.quantity));

    if (lines.length === 0) {
      setError('Enter the quantity coming back on at least one line.');
      return;
    }

    setSaving(true);
    try {
      const saved = await apiFetch<SalesReturnView>('/sales/returns', {
        method: 'POST',
        body: JSON.stringify({
          deliveryId,
          returnDate,
          ...(note.trim() ? { note: note.trim() } : {}),
          lines,
        }),
      });
      onSaved(`${saved.docNo} created as a draft against ${saved.deliveryDocNo}.`);
    } catch (caught) {
      setError(caught instanceof ApiError ? caught.message : 'Failed to create the return');
    } finally {
      setSaving(false);
    }
  };

  return (
    <form onSubmit={submit} className="space-y-5 rounded-xl border border-slate-200 bg-white p-6">
      <div className="flex items-center justify-between">
        <h2 className="text-lg font-semibold text-slate-900">New sales return</h2>
        <button
          type="button"
          onClick={onCancel}
          className="text-sm font-medium text-slate-500 hover:text-slate-700"
        >
          Close
        </button>
      </div>

      <p className="text-sm text-slate-500">
        Goods come back at the cost they left at. A return reverses the revenue, output tax and
        receivable the invoice recognized, so only invoiced quantities that have not already come
        back can go on it. An uninvoiced delivery is corrected by reversing the delivery instead.
      </p>

      <div className="grid gap-4 sm:grid-cols-2">
        <label className="space-y-1">
          <span className={labelClass}>Delivery</span>
          <select
            aria-label="Delivery"
            value={deliveryId}
            onChange={(event) => chooseDelivery(event.target.value)}
            required
            className={inputClass}
          >
            <option value="">Select an invoiced delivery</option>
            {returnableDeliveries.map((candidate) => (
              <option key={candidate.id} value={candidate.id}>
                {candidate.docNo} · {candidate.customerName}
              </option>
            ))}
          </select>
        </label>

        <label className="space-y-1">
          <span className={labelClass}>Return date</span>
          <input
            aria-label="Return date"
            type="date"
            value={returnDate}
            onChange={(event) => setReturnDate(event.target.value)}
            required
            className={inputClass}
          />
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

      {returnableDeliveries.length === 0 ? (
        <p className="rounded-md bg-slate-50 px-3 py-2 text-sm text-slate-600">
          No delivery has anything that can come back yet. Invoice a delivery first; an uninvoiced
          delivery is corrected with Reverse on the Deliveries tab.
        </p>
      ) : null}

      {delivery ? (
        returnable.length === 0 ? (
          <p className="rounded-md bg-slate-50 px-3 py-2 text-sm text-slate-600">
            {delivery.docNo} has nothing left that can come back.
          </p>
        ) : (
          <div className="overflow-hidden rounded-lg border border-slate-200">
            <table className="w-full text-sm">
              <thead className="bg-slate-50 text-left text-xs uppercase tracking-wide text-slate-500">
                <tr>
                  <th className="px-4 py-3 font-medium">Item</th>
                  <th className="px-4 py-3 text-right font-medium">Invoiced</th>
                  <th className="px-4 py-3 text-right font-medium">Returnable</th>
                  <th className="px-4 py-3 font-medium">Returning</th>
                  <th className="px-4 py-3 text-right font-medium">Unit price</th>
                  <th className="px-4 py-3 text-right font-medium">Tax rate</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {returnable.map((line) => (
                  <tr key={line.id}>
                    <td className="px-4 py-3">
                      <p className="font-mono text-slate-900">{line.itemSku}</p>
                      <p className="text-xs text-slate-500">{line.itemName}</p>
                    </td>
                    <td className="px-4 py-3 text-right font-mono text-slate-600">
                      {trimZeros(line.invoicedQuantity)} {line.baseUomCode}
                    </td>
                    <td className="px-4 py-3 text-right font-mono text-slate-600">
                      {trimZeros(line.remainingToReturn)} {line.baseUomCode}
                    </td>
                    <td className="px-4 py-3">
                      <input
                        aria-label={`Returning ${line.itemSku}`}
                        value={quantities[line.id] ?? ''}
                        onChange={(event) =>
                          setQuantities((current) => ({
                            ...current,
                            [line.id]: event.target.value,
                          }))
                        }
                        inputMode="decimal"
                        className={`${inputClass} w-32 font-mono`}
                      />
                    </td>
                    <td className="px-4 py-3 text-right font-mono text-slate-600">
                      {formatMoney(line.unitPrice)}
                    </td>
                    <td className="px-4 py-3 text-right font-mono text-slate-600">
                      {trimZeros(line.taxRate)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )
      ) : null}

      <div className="flex flex-wrap justify-end gap-6 border-t border-slate-100 pt-4 text-sm">
        <span className="text-slate-500">
          Net <span className="font-mono text-slate-900">{formatMicro(totals.net)}</span>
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
          disabled={saving}
          className="rounded-md bg-brand-600 px-4 py-2 text-sm font-semibold text-white hover:bg-brand-700 disabled:opacity-60"
        >
          {saving ? 'Saving…' : 'Save draft'}
        </button>
      </div>
    </form>
  );
}

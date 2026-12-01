import type { GoodsReceiptView, PurchaseOrderView } from '@wistally/contracts';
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

export interface GoodsReceiptFormProps {
  readonly orders: readonly PurchaseOrderView[];
  readonly onSaved: (message: string) => void;
  readonly onCancel: () => void;
}

export function GoodsReceiptForm({ orders, onSaved, onCancel }: GoodsReceiptFormProps) {
  const [purchaseOrderId, setPurchaseOrderId] = useState('');
  const [receiptDate, setReceiptDate] = useState(today());
  const [note, setNote] = useState('');
  const [quantities, setQuantities] = useState<Record<string, string>>({});
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  const order = orders.find((candidate) => candidate.id === purchaseOrderId) ?? null;
  const outstanding = order?.lines.filter((line) => line.remainingQuantity !== '0.000000') ?? [];

  const chooseOrder = (id: string) => {
    setPurchaseOrderId(id);
    const chosen = orders.find((candidate) => candidate.id === id);
    const defaults: Record<string, string> = {};
    for (const line of chosen?.lines ?? []) {
      if (line.remainingQuantity !== '0.000000') {
        defaults[line.id] = trimZeros(line.remainingQuantity);
      }
    }
    setQuantities(defaults);
  };

  const totals = outstanding.reduce(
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

    const lines = outstanding
      .map((line) => ({
        purchaseOrderLineId: line.id,
        quantity: (quantities[line.id] ?? '').trim(),
      }))
      .filter((line) => line.quantity.length > 0 && /[1-9]/.test(line.quantity));

    if (!purchaseOrderId) {
      setError('Choose the purchase order these goods arrived against.');
      return;
    }
    if (lines.length === 0) {
      setError('Enter the quantity received on at least one line.');
      return;
    }

    setSaving(true);
    try {
      const saved = await apiFetch<GoodsReceiptView>('/purchasing/receipts', {
        method: 'POST',
        body: JSON.stringify({
          purchaseOrderId,
          receiptDate,
          ...(note.trim() ? { note: note.trim() } : {}),
          lines,
        }),
      });
      onSaved(`${saved.docNo} created as a draft against ${saved.purchaseOrderDocNo}.`);
    } catch (caught) {
      setError(caught instanceof ApiError ? caught.message : 'Failed to create the receipt');
    } finally {
      setSaving(false);
    }
  };

  return (
    <form onSubmit={submit} className="space-y-5 rounded-xl border border-slate-200 bg-white p-6">
      <div className="flex items-center justify-between">
        <h2 className="text-lg font-semibold text-slate-900">New goods receipt</h2>
        <button
          type="button"
          onClick={onCancel}
          className="text-sm font-medium text-slate-500 hover:text-slate-700"
        >
          Close
        </button>
      </div>

      <p className="text-sm text-slate-500">
        Goods arrive against an approved order. Quantities default to what is still outstanding and
        may be reduced for a partial delivery.
      </p>

      <div className="grid gap-4 sm:grid-cols-2">
        <label className="space-y-1">
          <span className={labelClass}>Purchase order</span>
          <select
            aria-label="Purchase order"
            value={purchaseOrderId}
            onChange={(event) => chooseOrder(event.target.value)}
            required
            className={inputClass}
          >
            <option value="">Select an approved order</option>
            {orders.map((candidate) => (
              <option key={candidate.id} value={candidate.id}>
                {candidate.docNo} · {candidate.supplierName}
              </option>
            ))}
          </select>
        </label>

        <label className="space-y-1">
          <span className={labelClass}>Receipt date</span>
          <input
            aria-label="Receipt date"
            type="date"
            value={receiptDate}
            onChange={(event) => setReceiptDate(event.target.value)}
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

      {order ? (
        outstanding.length === 0 ? (
          <p className="rounded-md bg-slate-50 px-3 py-2 text-sm text-slate-600">
            {order.docNo} has nothing left to receive.
          </p>
        ) : (
          <div className="overflow-hidden rounded-lg border border-slate-200">
            <table className="w-full text-sm">
              <thead className="bg-slate-50 text-left text-xs uppercase tracking-wide text-slate-500">
                <tr>
                  <th className="px-4 py-3 font-medium">Item</th>
                  <th className="px-4 py-3 text-right font-medium">Outstanding</th>
                  <th className="px-4 py-3 font-medium">Receiving</th>
                  <th className="px-4 py-3 text-right font-medium">Unit price</th>
                  <th className="px-4 py-3 text-right font-medium">Tax rate</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {outstanding.map((line) => (
                  <tr key={line.id}>
                    <td className="px-4 py-3">
                      <p className="font-mono text-slate-900">{line.itemSku}</p>
                      <p className="text-xs text-slate-500">{line.itemName}</p>
                    </td>
                    <td className="px-4 py-3 text-right font-mono text-slate-600">
                      {trimZeros(line.remainingQuantity)} {line.baseUomCode}
                    </td>
                    <td className="px-4 py-3">
                      <input
                        aria-label={`Receiving ${line.itemSku}`}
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

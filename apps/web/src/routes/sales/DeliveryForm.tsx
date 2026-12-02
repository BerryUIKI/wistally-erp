import type { DeliveryView, SalesOrderView } from '@wistally/contracts';
import { type FormEvent, useState } from 'react';

import { ApiError, apiFetch } from '../../lib/api';
import { formatMoney, trimZeros } from '../../lib/format';

const inputClass =
  'w-full rounded-md border border-slate-300 px-3 py-2 text-sm outline-none focus:border-brand-500';
const labelClass = 'text-xs font-medium uppercase tracking-wide text-slate-500';

interface LineDraft {
  readonly key: string;
  readonly salesOrderLineId: string;
  readonly itemSku: string;
  readonly itemName: string;
  readonly baseUomCode: string;
  readonly remaining: string;
  readonly unitPrice: string;
  quantity: string;
}

function today(): string {
  return new Date().toISOString().slice(0, 10);
}

function isZero(value: string): boolean {
  const trimmed = value.trim();
  return trimmed === '' || /^0*(?:\.0*)?$/.test(trimmed);
}

function draftsFor(order: SalesOrderView): LineDraft[] {
  return order.lines
    .filter((line) => !isZero(line.remainingQuantity))
    .map((line) => ({
      key: line.id,
      salesOrderLineId: line.id,
      itemSku: line.itemSku,
      itemName: line.itemName,
      baseUomCode: line.baseUomCode,
      remaining: line.remainingQuantity,
      unitPrice: line.unitPrice,
      quantity: trimZeros(line.remainingQuantity),
    }));
}

export interface DeliveryFormProps {
  readonly orders: readonly SalesOrderView[];
  readonly onSaved: (message: string) => void;
  readonly onCancel: () => void;
}

export function DeliveryForm({ orders, onSaved, onCancel }: DeliveryFormProps) {
  const [salesOrderId, setSalesOrderId] = useState('');
  const [deliveryDate, setDeliveryDate] = useState(today());
  const [note, setNote] = useState('');
  const [lines, setLines] = useState<LineDraft[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  const selected = orders.find((order) => order.id === salesOrderId) ?? null;

  const chooseOrder = (id: string) => {
    setSalesOrderId(id);
    const order = orders.find((candidate) => candidate.id === id);
    setLines(order ? draftsFor(order) : []);
  };

  const update = (index: number, changes: Partial<LineDraft>) => {
    setLines((current) =>
      current.map((line, position) => (position === index ? { ...line, ...changes } : line)),
    );
  };

  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setError(null);

    const payload = {
      salesOrderId,
      deliveryDate,
      ...(note.trim() ? { note: note.trim() } : {}),
      lines: lines
        .filter((line) => !isZero(line.quantity))
        .map((line) => ({
          salesOrderLineId: line.salesOrderLineId,
          quantity: line.quantity.trim(),
        })),
    };

    setSaving(true);
    try {
      const saved = await apiFetch<DeliveryView>('/sales/deliveries', {
        method: 'POST',
        body: JSON.stringify(payload),
      });
      onSaved(`${saved.docNo} saved as a draft.`);
    } catch (caught) {
      setError(caught instanceof ApiError ? caught.message : 'Failed to save the delivery');
    } finally {
      setSaving(false);
    }
  };

  return (
    <form onSubmit={submit} className="space-y-5 rounded-xl border border-slate-200 bg-white p-6">
      <div className="flex items-center justify-between">
        <h2 className="text-lg font-semibold text-slate-900">New delivery</h2>
        <button
          type="button"
          onClick={onCancel}
          className="text-sm font-medium text-slate-500 hover:text-slate-700"
        >
          Close
        </button>
      </div>

      <div className="grid gap-4 sm:grid-cols-2">
        <label className="space-y-1">
          <span className={labelClass}>Sales order</span>
          <select
            aria-label="Sales order"
            value={salesOrderId}
            onChange={(event) => chooseOrder(event.target.value)}
            required
            className={inputClass}
          >
            <option value="">Select an approved order</option>
            {orders.map((order) => (
              <option key={order.id} value={order.id}>
                {order.docNo} · {order.customerName}
              </option>
            ))}
          </select>
        </label>

        <label className="space-y-1">
          <span className={labelClass}>Delivery date</span>
          <input
            aria-label="Delivery date"
            type="date"
            value={deliveryDate}
            onChange={(event) => setDeliveryDate(event.target.value)}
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

      {selected === null ? (
        <p className="rounded-md bg-slate-50 px-3 py-2 text-sm text-slate-500">
          Choose an approved order to see what is still outstanding.
        </p>
      ) : lines.length === 0 ? (
        <p className="rounded-md bg-slate-50 px-3 py-2 text-sm text-slate-500">
          Every line on {selected.docNo} has already been delivered.
        </p>
      ) : (
        <div className="space-y-3">
          <div className="flex items-center justify-between">
            <span className={labelClass}>Lines to deliver</span>
            <span className="text-xs text-slate-500">
              Pre-filled with the outstanding quantity.
            </span>
          </div>
          {lines.map((line, index) => (
            <div key={line.key} className="flex flex-wrap items-end gap-3">
              <div className="min-w-56 flex-1">
                <p className="font-mono text-sm text-slate-900">{line.itemSku}</p>
                <p className="text-xs text-slate-500">{line.itemName}</p>
              </div>
              <div className="w-28 space-y-1 text-right">
                <span className={labelClass}>Outstanding</span>
                <p className="py-2 font-mono text-sm text-slate-600">
                  {trimZeros(line.remaining)} {line.baseUomCode}
                </p>
              </div>
              <label className="w-28 space-y-1">
                <span className={labelClass}>Quantity</span>
                <input
                  aria-label={`Quantity ${index + 1}`}
                  value={line.quantity}
                  onChange={(event) => update(index, { quantity: event.target.value })}
                  inputMode="decimal"
                  className={`${inputClass} font-mono`}
                />
              </label>
              <div className="w-32 space-y-1 text-right">
                <span className={labelClass}>Unit price</span>
                <p className="py-2 font-mono text-sm text-slate-600">
                  {formatMoney(line.unitPrice)}
                </p>
              </div>
            </div>
          ))}
        </div>
      )}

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
          disabled={saving || salesOrderId === ''}
          className="rounded-md bg-brand-600 px-4 py-2 text-sm font-semibold text-white hover:bg-brand-700 disabled:opacity-60"
        >
          {saving ? 'Saving…' : 'Save draft'}
        </button>
      </div>
    </form>
  );
}

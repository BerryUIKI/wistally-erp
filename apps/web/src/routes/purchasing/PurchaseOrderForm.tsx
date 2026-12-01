import type { ItemView, PartyView, PurchaseOrderView, WarehouseView } from '@wistally/contracts';
import { type FormEvent, useState } from 'react';

import { ApiError, apiFetch } from '../../lib/api';
import { formatMicro, parseDecimal } from '../../lib/decimal';
import { trimZeros } from '../../lib/format';

const inputClass =
  'w-full rounded-md border border-slate-300 px-3 py-2 text-sm outline-none focus:border-brand-500';
const labelClass = 'text-xs font-medium uppercase tracking-wide text-slate-500';
const MICRO = 1_000_000n;

interface LineDraft {
  readonly key: number;
  itemId: string;
  quantity: string;
  unitPrice: string;
  taxRate: string;
}

let nextLineKey = 1;

function nextKey(): number {
  nextLineKey += 1;
  return nextLineKey;
}

function newLine(): LineDraft {
  return { key: nextKey(), itemId: '', quantity: '', unitPrice: '', taxRate: '0.13' };
}

function today(): string {
  return new Date().toISOString().slice(0, 10);
}

function linePreview(line: LineDraft) {
  const quantity = parseDecimal(line.quantity);
  const price = parseDecimal(line.unitPrice);
  const rate = parseDecimal(line.taxRate);
  if (quantity === null || price === null || rate === null) {
    return null;
  }
  const net = (quantity * price) / MICRO;
  const tax = (net * rate) / MICRO;
  return { net, tax, gross: net + tax };
}

export interface PurchaseOrderFormProps {
  readonly warehouses: readonly WarehouseView[];
  readonly suppliers: readonly PartyView[];
  readonly items: readonly ItemView[];
  readonly initial?: PurchaseOrderView | undefined;
  readonly onSaved: (message: string) => void;
  readonly onCancel: () => void;
}

export function PurchaseOrderForm({
  warehouses,
  suppliers,
  items,
  initial,
  onSaved,
  onCancel,
}: PurchaseOrderFormProps) {
  const [supplierPartyId, setSupplierPartyId] = useState(initial?.supplierPartyId ?? '');
  const [warehouseId, setWarehouseId] = useState(initial?.warehouseId ?? '');
  const [orderDate, setOrderDate] = useState(initial?.orderDate ?? today());
  const [expectedDate, setExpectedDate] = useState(initial?.expectedDate ?? '');
  const [note, setNote] = useState(initial?.note ?? '');
  const [lines, setLines] = useState<LineDraft[]>(
    initial && initial.lines.length > 0
      ? initial.lines.map((line) => ({
          key: nextKey(),
          itemId: line.itemId,
          quantity: trimZeros(line.quantity),
          unitPrice: trimZeros(line.unitPrice),
          taxRate: trimZeros(line.taxRate),
        }))
      : [newLine()],
  );
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  const update = (index: number, changes: Partial<LineDraft>) => {
    setLines((current) =>
      current.map((line, position) => (position === index ? { ...line, ...changes } : line)),
    );
  };

  const totals = lines.reduce(
    (sum, line) => {
      const preview = linePreview(line);
      return {
        net: sum.net + (preview?.net ?? 0n),
        tax: sum.tax + (preview?.tax ?? 0n),
        gross: sum.gross + (preview?.gross ?? 0n),
      };
    },
    { net: 0n, tax: 0n, gross: 0n },
  );

  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setError(null);

    const payload = {
      supplierPartyId,
      warehouseId,
      orderDate,
      ...(expectedDate ? { expectedDate } : {}),
      ...(note.trim() ? { note: note.trim() } : {}),
      lines: lines
        .filter((line) => line.itemId)
        .map((line) => ({
          itemId: line.itemId,
          quantity: line.quantity.trim(),
          unitPrice: line.unitPrice.trim(),
          taxRate: line.taxRate.trim(),
        })),
    };

    setSaving(true);
    try {
      const saved = initial
        ? await apiFetch<PurchaseOrderView>(`/purchasing/orders/${initial.id}`, {
            method: 'PUT',
            body: JSON.stringify(payload),
          })
        : await apiFetch<PurchaseOrderView>('/purchasing/orders', {
            method: 'POST',
            body: JSON.stringify(payload),
          });
      onSaved(`${saved.docNo} saved as a draft.`);
    } catch (caught) {
      setError(caught instanceof ApiError ? caught.message : 'Failed to save the order');
    } finally {
      setSaving(false);
    }
  };

  const goodsItems = items.filter((item) => item.itemType === 'goods');

  return (
    <form onSubmit={submit} className="space-y-5 rounded-xl border border-slate-200 bg-white p-6">
      <div className="flex items-center justify-between">
        <h2 className="text-lg font-semibold text-slate-900">
          {initial ? `Edit ${initial.docNo}` : 'New purchase order'}
        </h2>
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
          <span className={labelClass}>Supplier</span>
          <select
            aria-label="Supplier"
            value={supplierPartyId}
            onChange={(event) => setSupplierPartyId(event.target.value)}
            required
            className={inputClass}
          >
            <option value="">Select a supplier</option>
            {suppliers.map((supplier) => (
              <option key={supplier.id} value={supplier.id}>
                {supplier.code} · {supplier.name}
              </option>
            ))}
          </select>
        </label>

        <label className="space-y-1">
          <span className={labelClass}>Deliver to</span>
          <select
            aria-label="Warehouse"
            value={warehouseId}
            onChange={(event) => setWarehouseId(event.target.value)}
            required
            className={inputClass}
          >
            <option value="">Select a warehouse</option>
            {warehouses.map((warehouse) => (
              <option key={warehouse.id} value={warehouse.id}>
                {warehouse.code} · {warehouse.name}
              </option>
            ))}
          </select>
        </label>

        <label className="space-y-1">
          <span className={labelClass}>Order date</span>
          <input
            aria-label="Order date"
            type="date"
            value={orderDate}
            onChange={(event) => setOrderDate(event.target.value)}
            required
            className={inputClass}
          />
        </label>

        <label className="space-y-1">
          <span className={labelClass}>Expected date</span>
          <input
            aria-label="Expected date"
            type="date"
            value={expectedDate}
            onChange={(event) => setExpectedDate(event.target.value)}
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

      <div className="space-y-3">
        <div className="flex items-center justify-between">
          <span className={labelClass}>Lines</span>
          <button
            type="button"
            onClick={() => setLines((current) => [...current, newLine()])}
            className="text-xs font-medium text-brand-600 hover:text-brand-700"
          >
            Add line
          </button>
        </div>

        {lines.map((line, index) => {
          const preview = linePreview(line);
          return (
            <div key={line.key} className="flex flex-wrap items-end gap-3">
              <label className="min-w-56 flex-1 space-y-1">
                <span className={labelClass}>Item</span>
                <select
                  aria-label={`Item ${index + 1}`}
                  value={line.itemId}
                  onChange={(event) => update(index, { itemId: event.target.value })}
                  className={inputClass}
                >
                  <option value="">Select an item</option>
                  {goodsItems.map((item) => (
                    <option key={item.id} value={item.id}>
                      {item.sku} · {item.name}
                    </option>
                  ))}
                </select>
              </label>
              <label className="w-28 space-y-1">
                <span className={labelClass}>Quantity</span>
                <input
                  aria-label={`Quantity ${index + 1}`}
                  value={line.quantity}
                  onChange={(event) => update(index, { quantity: event.target.value })}
                  inputMode="decimal"
                  placeholder="10"
                  className={`${inputClass} font-mono`}
                />
              </label>
              <label className="w-32 space-y-1">
                <span className={labelClass}>Unit price</span>
                <input
                  aria-label={`Unit price ${index + 1}`}
                  value={line.unitPrice}
                  onChange={(event) => update(index, { unitPrice: event.target.value })}
                  inputMode="decimal"
                  placeholder="12.50"
                  className={`${inputClass} font-mono`}
                />
              </label>
              <label className="w-24 space-y-1">
                <span className={labelClass}>Tax rate</span>
                <input
                  aria-label={`Tax rate ${index + 1}`}
                  value={line.taxRate}
                  onChange={(event) => update(index, { taxRate: event.target.value })}
                  inputMode="decimal"
                  placeholder="0.13"
                  className={`${inputClass} font-mono`}
                />
              </label>
              <div className="w-32 space-y-1 text-right">
                <span className={labelClass}>Line total</span>
                <p className="py-2 font-mono text-sm text-slate-700">
                  {preview ? formatMicro(preview.gross) : '—'}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setLines((current) => current.filter((_, at) => at !== index))}
                disabled={lines.length === 1}
                className="pb-2 text-xs font-medium text-slate-500 hover:text-slate-700 disabled:opacity-40"
              >
                Remove
              </button>
            </div>
          );
        })}
      </div>

      <div className="flex flex-wrap justify-end gap-6 border-t border-slate-100 pt-4 text-sm">
        <span className="text-slate-500">
          Net <span className="font-mono text-slate-900">{formatMicro(totals.net)}</span>
        </span>
        <span className="text-slate-500">
          Tax <span className="font-mono text-slate-900">{formatMicro(totals.tax)}</span>
        </span>
        <span className="font-medium text-slate-700">
          Gross <span className="font-mono text-slate-900">{formatMicro(totals.gross)}</span>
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

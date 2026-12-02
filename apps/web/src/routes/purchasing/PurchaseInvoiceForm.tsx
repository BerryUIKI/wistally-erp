import type { GoodsReceiptView, PurchaseInvoiceView } from '@wistally/contracts';
import { type FormEvent, useState } from 'react';

import { ApiError, apiFetch } from '../../lib/api';
import { formatMicro, parseDecimal } from '../../lib/decimal';
import { formatMoney, trimZeros } from '../../lib/format';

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

export interface PurchaseInvoiceFormProps {
  readonly receipts: readonly GoodsReceiptView[];
  readonly onSaved: (message: string) => void;
  readonly onCancel: () => void;
}

export function PurchaseInvoiceForm({ receipts, onSaved, onCancel }: PurchaseInvoiceFormProps) {
  const [goodsReceiptId, setGoodsReceiptId] = useState('');
  const [invoiceDate, setInvoiceDate] = useState(today());
  const [dueDate, setDueDate] = useState('');
  const [note, setNote] = useState('');
  const [lines, setLines] = useState<Record<string, LineDraft>>({});
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  const receipt = receipts.find((candidate) => candidate.id === goodsReceiptId) ?? null;
  const openLines = receipt?.lines.filter((line) => line.remainingToInvoice !== '0.000000') ?? [];

  const chooseReceipt = (id: string) => {
    setGoodsReceiptId(id);
    const chosen = receipts.find((candidate) => candidate.id === id);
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
      return { net: sum.net + net, total: sum.total + net + tax };
    },
    { net: 0n, total: 0n },
  );

  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setError(null);

    if (!goodsReceiptId) {
      setError('Choose the goods receipt this invoice covers.');
      return;
    }
    const payloadLines = openLines
      .map((line) => ({ line, draft: lines[line.id] }))
      .filter((entry) => entry.draft !== undefined)
      .map(({ line, draft }) => ({
        goodsReceiptLineId: line.id,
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
      const saved = await apiFetch<PurchaseInvoiceView>('/purchasing/invoices', {
        method: 'POST',
        body: JSON.stringify({
          goodsReceiptId,
          invoiceDate,
          ...(dueDate ? { dueDate } : {}),
          ...(note.trim() ? { note: note.trim() } : {}),
          lines: payloadLines,
        }),
      });
      onSaved(`${saved.docNo} created as a draft against ${saved.receiptDocNo}.`);
    } catch (caught) {
      setError(caught instanceof ApiError ? caught.message : 'Failed to create the invoice');
    } finally {
      setSaving(false);
    }
  };

  return (
    <form onSubmit={submit} className="space-y-5 rounded-xl border border-slate-200 bg-white p-6">
      <div className="flex items-center justify-between">
        <h2 className="text-lg font-semibold text-slate-900">New purchase invoice</h2>
        <button
          type="button"
          onClick={onCancel}
          className="text-sm font-medium text-slate-500 hover:text-slate-700"
        >
          Close
        </button>
      </div>

      <p className="text-sm text-slate-500">
        An invoice reverses the receipt's accrual at the receipt price and books the difference to
        inventory, so changing a price here records a purchase price variance.
      </p>

      <div className="grid gap-4 sm:grid-cols-2">
        <label className="space-y-1">
          <span className={labelClass}>Goods receipt</span>
          <select
            aria-label="Goods receipt"
            value={goodsReceiptId}
            onChange={(event) => chooseReceipt(event.target.value)}
            required
            className={inputClass}
          >
            <option value="">Select a posted receipt</option>
            {receipts.map((candidate) => (
              <option key={candidate.id} value={candidate.id}>
                {candidate.docNo} · {candidate.supplierName}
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
          <span className="block text-xs text-slate-400">
            Leave empty to use the supplier's payment terms.
          </span>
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

      {receipt ? (
        openLines.length === 0 ? (
          <p className="rounded-md bg-slate-50 px-3 py-2 text-sm text-slate-600">
            {receipt.docNo} is fully invoiced.
          </p>
        ) : (
          <div className="overflow-hidden rounded-lg border border-slate-200">
            <table className="w-full text-sm">
              <thead className="bg-slate-50 text-left text-xs uppercase tracking-wide text-slate-500">
                <tr>
                  <th className="px-4 py-3 font-medium">Item</th>
                  <th className="px-4 py-3 text-right font-medium">Uninvoiced</th>
                  <th className="px-4 py-3 font-medium">Invoicing</th>
                  <th className="px-4 py-3 font-medium">Unit price</th>
                  <th className="px-4 py-3 font-medium">Tax rate</th>
                  <th className="px-4 py-3 text-right font-medium">Received at</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {openLines.map((line) => {
                  const draft = lines[line.id];
                  return (
                    <tr key={line.id}>
                      <td className="px-4 py-3">
                        <p className="font-mono text-slate-900">{line.itemSku}</p>
                        <p className="text-xs text-slate-500">{line.itemName}</p>
                      </td>
                      <td className="px-4 py-3 text-right font-mono text-slate-600">
                        {trimZeros(line.remainingToInvoice)} {line.baseUomCode}
                      </td>
                      <td className="px-4 py-3">
                        <input
                          aria-label={`Invoicing ${line.itemSku}`}
                          value={draft?.quantity ?? ''}
                          onChange={(event) => update(line.id, { quantity: event.target.value })}
                          inputMode="decimal"
                          className={`${inputClass} w-24 font-mono`}
                        />
                      </td>
                      <td className="px-4 py-3">
                        <input
                          aria-label={`Unit price ${line.itemSku}`}
                          value={draft?.unitPrice ?? ''}
                          onChange={(event) => update(line.id, { unitPrice: event.target.value })}
                          inputMode="decimal"
                          className={`${inputClass} w-28 font-mono`}
                        />
                      </td>
                      <td className="px-4 py-3">
                        <input
                          aria-label={`Tax rate ${line.itemSku}`}
                          value={draft?.taxRate ?? ''}
                          onChange={(event) => update(line.id, { taxRate: event.target.value })}
                          inputMode="decimal"
                          className={`${inputClass} w-20 font-mono`}
                        />
                      </td>
                      <td className="px-4 py-3 text-right font-mono text-slate-500">
                        {formatMoney(line.unitPrice)}
                      </td>
                    </tr>
                  );
                })}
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

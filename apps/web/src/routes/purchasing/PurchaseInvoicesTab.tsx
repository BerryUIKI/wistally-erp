import { useQuery, useQueryClient } from '@tanstack/react-query';
import type { GoodsReceiptView, PurchaseInvoiceView } from '@wistally/contracts';
import { useState } from 'react';

import { DocumentStatusBadge } from '../../components/DocumentStatusBadge';
import { Spinner } from '../../components/Spinner';
import { ApiError, apiFetch } from '../../lib/api';
import { useAuth } from '../../lib/auth';
import { formatDateTime, formatMoney, trimZeros } from '../../lib/format';
import { PurchaseInvoiceForm } from './PurchaseInvoiceForm';

type InvoiceAction = 'submit' | 'approve' | 'post' | 'cancel' | 'reverse';

export function PurchaseInvoicesTab() {
  const { can } = useAuth();
  const queryClient = useQueryClient();
  const [formOpen, setFormOpen] = useState(false);
  const [selected, setSelected] = useState<PurchaseInvoiceView | null>(null);
  const [flash, setFlash] = useState<string | null>(null);

  const canCreate = can('purchasing.invoice.create');
  const canPost = can('purchasing.invoice.post');

  const receipts = useQuery({
    queryKey: ['goods-receipts', 'posted'],
    queryFn: () => apiFetch<GoodsReceiptView[]>('/purchasing/receipts?status=posted&limit=200'),
    enabled: formOpen,
  });
  const invoices = useQuery({
    queryKey: ['purchase-invoices'],
    queryFn: () => apiFetch<PurchaseInvoiceView[]>('/purchasing/invoices?limit=100'),
  });

  const refresh = async (message?: string) => {
    if (message) {
      setFlash(message);
    }
    setFormOpen(false);
    setSelected(null);
    await Promise.all([
      queryClient.invalidateQueries({ queryKey: ['purchase-invoices'] }),
      queryClient.invalidateQueries({ queryKey: ['goods-receipts'] }),
      queryClient.invalidateQueries({ queryKey: ['open-items'] }),
      queryClient.invalidateQueries({ queryKey: ['journal-entries'] }),
    ]);
  };

  return (
    <div className="space-y-6">
      {flash ? (
        <output className="block rounded-md bg-emerald-50 px-3 py-2 text-sm text-emerald-800">
          {flash}
        </output>
      ) : null}

      {formOpen ? (
        <PurchaseInvoiceForm
          receipts={receipts.data ?? []}
          onSaved={(message) => void refresh(message)}
          onCancel={() => setFormOpen(false)}
        />
      ) : (
        <div className="flex justify-end">
          {canCreate ? (
            <button
              type="button"
              onClick={() => {
                setFlash(null);
                setSelected(null);
                setFormOpen(true);
              }}
              className="rounded-md bg-brand-600 px-4 py-2 text-sm font-semibold text-white hover:bg-brand-700"
            >
              New purchase invoice
            </button>
          ) : null}
        </div>
      )}

      {selected ? (
        <PurchaseInvoiceDetail
          invoice={selected}
          canCreate={canCreate}
          canPost={canPost}
          onChanged={(message) => void refresh(message)}
          onClose={() => setSelected(null)}
        />
      ) : null}

      <section className="overflow-hidden rounded-xl border border-slate-200 bg-white">
        {invoices.isPending ? (
          <div className="p-6">
            <Spinner label="Loading purchase invoices…" />
          </div>
        ) : invoices.isError ? (
          <p className="p-6 text-sm text-red-700">
            {invoices.error instanceof ApiError
              ? invoices.error.message
              : 'Failed to load purchase invoices'}
          </p>
        ) : invoices.data.length === 0 ? (
          <p className="p-6 text-sm text-slate-500">
            No purchase invoices yet. Invoice a posted goods receipt to book the payable.
          </p>
        ) : (
          <table className="w-full text-sm">
            <thead className="bg-slate-50 text-left text-xs uppercase tracking-wide text-slate-500">
              <tr>
                <th className="px-5 py-3 font-medium">Document</th>
                <th className="px-5 py-3 font-medium">Receipt</th>
                <th className="px-5 py-3 font-medium">Supplier</th>
                <th className="px-5 py-3 font-medium">Due</th>
                <th className="px-5 py-3 font-medium">Status</th>
                <th className="px-5 py-3 text-right font-medium">Gross</th>
                <th className="px-5 py-3 font-medium" />
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {invoices.data.map((invoice) => (
                <tr key={invoice.id} className="hover:bg-slate-50/60">
                  <td className="px-5 py-3 font-mono text-slate-900">{invoice.docNo}</td>
                  <td className="px-5 py-3 font-mono text-slate-600">{invoice.receiptDocNo}</td>
                  <td className="px-5 py-3 text-slate-600">{invoice.supplierName}</td>
                  <td className="px-5 py-3 text-slate-600">{invoice.dueDate}</td>
                  <td className="px-5 py-3">
                    <DocumentStatusBadge status={invoice.status} />
                  </td>
                  <td className="px-5 py-3 text-right font-mono text-slate-900">
                    {formatMoney(invoice.grossAmount)}
                  </td>
                  <td className="px-5 py-3 text-right">
                    <button
                      type="button"
                      onClick={() => setSelected(invoice)}
                      className="text-xs font-medium text-slate-500 hover:text-slate-700"
                    >
                      Open
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </section>
    </div>
  );
}

function PurchaseInvoiceDetail({
  invoice,
  canCreate,
  canPost,
  onChanged,
  onClose,
}: {
  readonly invoice: PurchaseInvoiceView;
  readonly canCreate: boolean;
  readonly canPost: boolean;
  readonly onChanged: (message: string) => void;
  readonly onClose: () => void;
}) {
  const [busy, setBusy] = useState<InvoiceAction | null>(null);
  const [error, setError] = useState<string | null>(null);

  const act = async (action: InvoiceAction) => {
    setError(null);
    setBusy(action);
    try {
      const updated = await apiFetch<PurchaseInvoiceView>(
        `/purchasing/invoices/${invoice.id}/${action}`,
        { method: 'POST' },
      );
      onChanged(
        action === 'post'
          ? updated.reversalOfDocNo
            ? `${updated.docNo} posted: the invoice entry reversed and the payable removed.`
            : `${updated.docNo} posted: the accrual reversed and the payable opened.`
          : action === 'reverse'
            ? `Reversal ${updated.docNo} created; submit, approve and post it to finish.`
            : `${updated.docNo} is now ${updated.status}.`,
      );
    } catch (caught) {
      setError(caught instanceof ApiError ? caught.message : 'Failed to change the invoice');
    } finally {
      setBusy(null);
    }
  };

  return (
    <section className="overflow-hidden rounded-xl border border-slate-200 bg-white">
      <header className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 px-5 py-4">
        <div>
          <h2 className="flex items-center gap-2 text-sm font-semibold text-slate-900">
            {invoice.docNo}
            <DocumentStatusBadge status={invoice.status} />
          </h2>
          <p className="mt-0.5 text-xs text-slate-500">
            {invoice.receiptDocNo} · {invoice.supplierName} · {invoice.invoiceDate} · due{' '}
            {invoice.dueDate}
            {invoice.reversalOfDocNo ? ` · reversal of ${invoice.reversalOfDocNo}` : ''}
            {invoice.postedAt ? ` · posted ${formatDateTime(invoice.postedAt)}` : ''}
          </p>
        </div>
        <div className="flex items-center gap-3">
          {invoice.status === 'draft' && canCreate ? (
            <button
              type="button"
              onClick={() => void act('submit')}
              disabled={busy !== null}
              className="rounded-md bg-brand-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-brand-700 disabled:opacity-60"
            >
              {busy === 'submit' ? 'Submitting…' : 'Submit'}
            </button>
          ) : null}
          {invoice.status === 'submitted' && canPost ? (
            <button
              type="button"
              onClick={() => void act('approve')}
              disabled={busy !== null}
              className="rounded-md bg-brand-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-brand-700 disabled:opacity-60"
            >
              {busy === 'approve' ? 'Approving…' : 'Approve'}
            </button>
          ) : null}
          {invoice.status === 'approved' && canPost ? (
            <button
              type="button"
              onClick={() => void act('post')}
              disabled={busy !== null}
              className="rounded-md bg-emerald-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-emerald-700 disabled:opacity-60"
            >
              {busy === 'post' ? 'Posting…' : 'Post'}
            </button>
          ) : null}
          {invoice.status === 'posted' && canPost ? (
            <button
              type="button"
              onClick={() => void act('reverse')}
              disabled={busy !== null}
              className="rounded-md border border-amber-300 px-3 py-1.5 text-xs font-medium text-amber-800 hover:bg-amber-50 disabled:opacity-60"
            >
              {busy === 'reverse' ? 'Opening…' : 'Reverse'}
            </button>
          ) : null}
          {(invoice.status === 'draft' ||
            invoice.status === 'submitted' ||
            invoice.status === 'approved') &&
          canCreate ? (
            <button
              type="button"
              onClick={() => void act('cancel')}
              disabled={busy !== null}
              className="rounded-md border border-slate-200 px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-60"
            >
              Cancel invoice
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

      <table className="w-full text-sm">
        <thead className="bg-slate-50 text-left text-xs uppercase tracking-wide text-slate-500">
          <tr>
            <th className="px-5 py-3 font-medium">Item</th>
            <th className="px-5 py-3 text-right font-medium">Quantity</th>
            <th className="px-5 py-3 text-right font-medium">Invoice price</th>
            <th className="px-5 py-3 text-right font-medium">Net</th>
            <th className="px-5 py-3 text-right font-medium">Tax</th>
            <th className="px-5 py-3 text-right font-medium">Gross</th>
            <th className="px-5 py-3 text-right font-medium">Accrued net</th>
          </tr>
        </thead>
        <tbody className="divide-y divide-slate-100">
          {invoice.lines.map((line) => (
            <tr key={line.id}>
              <td className="px-5 py-3">
                <p className="font-mono text-slate-900">{line.itemSku}</p>
                <p className="text-xs text-slate-500">{line.itemName}</p>
              </td>
              <td className="px-5 py-3 text-right font-mono text-slate-900">
                {trimZeros(line.quantity)} {line.baseUomCode}
              </td>
              <td className="px-5 py-3 text-right font-mono text-slate-600">
                {formatMoney(line.unitPrice)}
              </td>
              <td className="px-5 py-3 text-right font-mono text-slate-600">
                {formatMoney(line.netAmount)}
              </td>
              <td className="px-5 py-3 text-right font-mono text-slate-600">
                {formatMoney(line.taxAmount)}
              </td>
              <td className="px-5 py-3 text-right font-mono text-slate-900">
                {formatMoney(line.grossAmount)}
              </td>
              <td className="px-5 py-3 text-right font-mono text-slate-500">
                {formatMoney(line.accruedNetAmount)}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </section>
  );
}

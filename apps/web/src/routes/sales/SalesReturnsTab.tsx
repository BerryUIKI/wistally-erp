import { useQuery, useQueryClient } from '@tanstack/react-query';
import type { DeliveryView, SalesReturnView } from '@wistally/contracts';
import { useState } from 'react';

import { DocumentStatusBadge } from '../../components/DocumentStatusBadge';
import { Spinner } from '../../components/Spinner';
import { ApiError, apiFetch } from '../../lib/api';
import { useAuth } from '../../lib/auth';
import { formatDateTime, formatMoney, trimZeros } from '../../lib/format';
import { SalesReturnForm } from './SalesReturnForm';

type ReturnAction = 'submit' | 'approve' | 'post' | 'cancel';

export function SalesReturnsTab() {
  const { can } = useAuth();
  const queryClient = useQueryClient();
  const [formOpen, setFormOpen] = useState(false);
  const [selected, setSelected] = useState<SalesReturnView | null>(null);
  const [flash, setFlash] = useState<string | null>(null);

  const canCreate = can('sales.return.create');
  const canPost = can('sales.return.post');

  const deliveries = useQuery({
    queryKey: ['deliveries', 'posted'],
    queryFn: () => apiFetch<DeliveryView[]>('/sales/deliveries?status=posted&limit=200'),
    enabled: formOpen,
  });
  const returns = useQuery({
    queryKey: ['sales-returns'],
    queryFn: () => apiFetch<SalesReturnView[]>('/sales/returns?limit=100'),
  });

  const refresh = async (message?: string) => {
    if (message) {
      setFlash(message);
    }
    setFormOpen(false);
    setSelected(null);
    await Promise.all([
      queryClient.invalidateQueries({ queryKey: ['sales-returns'] }),
      queryClient.invalidateQueries({ queryKey: ['deliveries'] }),
      queryClient.invalidateQueries({ queryKey: ['inventory-balances'] }),
      queryClient.invalidateQueries({ queryKey: ['inventory-transactions'] }),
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
        <SalesReturnForm
          deliveries={deliveries.data ?? []}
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
              New sales return
            </button>
          ) : null}
        </div>
      )}

      {selected ? (
        <SalesReturnDetail
          salesReturn={selected}
          canCreate={canCreate}
          canPost={canPost}
          onChanged={(message) => void refresh(message)}
          onClose={() => setSelected(null)}
        />
      ) : null}

      <section className="overflow-hidden rounded-xl border border-slate-200 bg-white">
        {returns.isPending ? (
          <div className="p-6">
            <Spinner label="Loading sales returns…" />
          </div>
        ) : returns.isError ? (
          <p className="p-6 text-sm text-red-700">
            {returns.error instanceof ApiError
              ? returns.error.message
              : 'Failed to load sales returns'}
          </p>
        ) : returns.data.length === 0 ? (
          <p className="p-6 text-sm text-slate-500">
            No sales returns yet. Bring invoiced goods back against a posted delivery.
          </p>
        ) : (
          <table className="w-full text-sm">
            <thead className="bg-slate-50 text-left text-xs uppercase tracking-wide text-slate-500">
              <tr>
                <th className="px-5 py-3 font-medium">Document</th>
                <th className="px-5 py-3 font-medium">Delivery</th>
                <th className="px-5 py-3 font-medium">Customer</th>
                <th className="px-5 py-3 font-medium">Date</th>
                <th className="px-5 py-3 font-medium">Status</th>
                <th className="px-5 py-3 text-right font-medium">Gross</th>
                <th className="px-5 py-3 font-medium" />
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {returns.data.map((salesReturn) => (
                <tr key={salesReturn.id} className="hover:bg-slate-50/60">
                  <td className="px-5 py-3 font-mono text-slate-900">{salesReturn.docNo}</td>
                  <td className="px-5 py-3 font-mono text-slate-600">
                    {salesReturn.deliveryDocNo}
                  </td>
                  <td className="px-5 py-3 text-slate-600">{salesReturn.customerName}</td>
                  <td className="px-5 py-3 text-slate-600">{salesReturn.returnDate}</td>
                  <td className="px-5 py-3">
                    <DocumentStatusBadge status={salesReturn.status} />
                  </td>
                  <td className="px-5 py-3 text-right font-mono text-slate-900">
                    {formatMoney(salesReturn.grossAmount)}
                  </td>
                  <td className="px-5 py-3 text-right">
                    <button
                      type="button"
                      onClick={() => setSelected(salesReturn)}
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

function SalesReturnDetail({
  salesReturn,
  canCreate,
  canPost,
  onChanged,
  onClose,
}: {
  readonly salesReturn: SalesReturnView;
  readonly canCreate: boolean;
  readonly canPost: boolean;
  readonly onChanged: (message: string) => void;
  readonly onClose: () => void;
}) {
  const [busy, setBusy] = useState<ReturnAction | null>(null);
  const [error, setError] = useState<string | null>(null);

  const act = async (action: ReturnAction) => {
    setError(null);
    setBusy(action);
    try {
      const updated = await apiFetch<SalesReturnView>(
        `/sales/returns/${salesReturn.id}/${action}`,
        {
          method: 'POST',
        },
      );
      onChanged(
        action === 'post'
          ? `${updated.docNo} posted: stock came back at the delivery cost, and revenue, output tax and the receivable were reversed.`
          : `${updated.docNo} is now ${updated.status}.`,
      );
    } catch (caught) {
      setError(caught instanceof ApiError ? caught.message : 'Failed to change the return');
    } finally {
      setBusy(null);
    }
  };

  return (
    <section className="overflow-hidden rounded-xl border border-slate-200 bg-white">
      <header className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 px-5 py-4">
        <div>
          <h2 className="flex items-center gap-2 text-sm font-semibold text-slate-900">
            {salesReturn.docNo}
            <DocumentStatusBadge status={salesReturn.status} />
          </h2>
          <p className="mt-0.5 text-xs text-slate-500">
            {salesReturn.deliveryDocNo} · {salesReturn.orderDocNo} · {salesReturn.customerCode} ·{' '}
            {salesReturn.customerName} → {salesReturn.warehouseCode} · {salesReturn.returnDate}
            {salesReturn.postedAt ? ` · posted ${formatDateTime(salesReturn.postedAt)}` : ''}
          </p>
        </div>
        <div className="flex items-center gap-3">
          {salesReturn.status === 'draft' && canCreate ? (
            <button
              type="button"
              onClick={() => void act('submit')}
              disabled={busy !== null}
              className="rounded-md bg-brand-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-brand-700 disabled:opacity-60"
            >
              {busy === 'submit' ? 'Submitting…' : 'Submit'}
            </button>
          ) : null}
          {salesReturn.status === 'submitted' && canPost ? (
            <button
              type="button"
              onClick={() => void act('approve')}
              disabled={busy !== null}
              className="rounded-md bg-brand-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-brand-700 disabled:opacity-60"
            >
              {busy === 'approve' ? 'Approving…' : 'Approve'}
            </button>
          ) : null}
          {salesReturn.status === 'approved' && canPost ? (
            <button
              type="button"
              onClick={() => void act('post')}
              disabled={busy !== null}
              className="rounded-md bg-emerald-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-emerald-700 disabled:opacity-60"
            >
              {busy === 'post' ? 'Posting…' : 'Post'}
            </button>
          ) : null}
          {(salesReturn.status === 'draft' ||
            salesReturn.status === 'submitted' ||
            salesReturn.status === 'approved') &&
          canCreate ? (
            <button
              type="button"
              onClick={() => void act('cancel')}
              disabled={busy !== null}
              className="rounded-md border border-slate-200 px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-60"
            >
              Cancel return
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
            <th className="px-5 py-3 text-right font-medium">Returned</th>
            <th className="px-5 py-3 text-right font-medium">Unit price</th>
            <th className="px-5 py-3 text-right font-medium">Net</th>
            <th className="px-5 py-3 text-right font-medium">Tax</th>
            <th className="px-5 py-3 text-right font-medium">Gross</th>
          </tr>
        </thead>
        <tbody className="divide-y divide-slate-100">
          {salesReturn.lines.map((line) => (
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
            </tr>
          ))}
        </tbody>
      </table>
    </section>
  );
}

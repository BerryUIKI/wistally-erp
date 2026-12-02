import { useQuery, useQueryClient } from '@tanstack/react-query';
import type { DeliveryView, SalesOrderView } from '@wistally/contracts';
import { useState } from 'react';

import { DocumentStatusBadge } from '../../components/DocumentStatusBadge';
import { Spinner } from '../../components/Spinner';
import { ApiError, apiFetch } from '../../lib/api';
import { useAuth } from '../../lib/auth';
import { formatMoney, trimZeros } from '../../lib/format';
import { DeliveryForm } from './DeliveryForm';

type DeliveryAction = 'submit' | 'approve' | 'post' | 'cancel' | 'reverse';

export function DeliveriesTab() {
  const { can } = useAuth();
  const queryClient = useQueryClient();
  const [formOpen, setFormOpen] = useState(false);
  const [selected, setSelected] = useState<DeliveryView | null>(null);
  const [flash, setFlash] = useState<string | null>(null);

  const canCreate = can('sales.delivery.create');
  const canPost = can('sales.delivery.post');

  const approvedOrders = useQuery({
    queryKey: ['sales-orders', 'approved'],
    queryFn: () => apiFetch<SalesOrderView[]>('/sales/orders?status=approved&limit=200'),
    enabled: formOpen,
  });
  const deliveries = useQuery({
    queryKey: ['deliveries'],
    queryFn: () => apiFetch<DeliveryView[]>('/sales/deliveries?limit=100'),
  });

  const refresh = async (message?: string) => {
    if (message) {
      setFlash(message);
    }
    setFormOpen(false);
    setSelected(null);
    await Promise.all([
      queryClient.invalidateQueries({ queryKey: ['deliveries'] }),
      queryClient.invalidateQueries({ queryKey: ['sales-orders'] }),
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
        <DeliveryForm
          orders={approvedOrders.data ?? []}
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
              New delivery
            </button>
          ) : null}
        </div>
      )}

      {selected ? (
        <DeliveryDetail
          delivery={selected}
          canCreate={canCreate}
          canPost={canPost}
          onChanged={(message) => void refresh(message)}
          onClose={() => setSelected(null)}
        />
      ) : null}

      <section className="overflow-hidden rounded-xl border border-slate-200 bg-white">
        {deliveries.isPending ? (
          <div className="p-6">
            <Spinner label="Loading deliveries…" />
          </div>
        ) : deliveries.isError ? (
          <p className="p-6 text-sm text-red-700">
            {deliveries.error instanceof ApiError
              ? deliveries.error.message
              : 'Failed to load deliveries'}
          </p>
        ) : deliveries.data.length === 0 ? (
          <p className="p-6 text-sm text-slate-500">
            No deliveries yet. Ship against an approved sales order.
          </p>
        ) : (
          <table className="w-full text-sm">
            <thead className="bg-slate-50 text-left text-xs uppercase tracking-wide text-slate-500">
              <tr>
                <th className="px-5 py-3 font-medium">Document</th>
                <th className="px-5 py-3 font-medium">Order</th>
                <th className="px-5 py-3 font-medium">Customer</th>
                <th className="px-5 py-3 font-medium">Date</th>
                <th className="px-5 py-3 font-medium">Status</th>
                <th className="px-5 py-3 text-right font-medium">Gross</th>
                <th className="px-5 py-3 font-medium" />
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {deliveries.data.map((delivery) => (
                <tr key={delivery.id} className="hover:bg-slate-50/60">
                  <td className="px-5 py-3 font-mono text-slate-900">{delivery.docNo}</td>
                  <td className="px-5 py-3 font-mono text-slate-600">{delivery.orderDocNo}</td>
                  <td className="px-5 py-3 text-slate-600">{delivery.customerName}</td>
                  <td className="px-5 py-3 text-slate-600">{delivery.deliveryDate}</td>
                  <td className="px-5 py-3">
                    <DocumentStatusBadge status={delivery.status} />
                  </td>
                  <td className="px-5 py-3 text-right font-mono text-slate-900">
                    {formatMoney(delivery.grossAmount)}
                  </td>
                  <td className="px-5 py-3 text-right">
                    <button
                      type="button"
                      onClick={() => setSelected(delivery)}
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

function DeliveryDetail({
  delivery,
  canCreate,
  canPost,
  onChanged,
  onClose,
}: {
  readonly delivery: DeliveryView;
  readonly canCreate: boolean;
  readonly canPost: boolean;
  readonly onChanged: (message: string) => void;
  readonly onClose: () => void;
}) {
  const [busy, setBusy] = useState<DeliveryAction | null>(null);
  const [error, setError] = useState<string | null>(null);

  const act = async (action: DeliveryAction) => {
    setError(null);
    setBusy(action);
    try {
      const updated = await apiFetch<DeliveryView>(`/sales/deliveries/${delivery.id}/${action}`, {
        method: 'POST',
      });
      onChanged(
        action === 'post'
          ? updated.reversalOfDocNo
            ? `${updated.docNo} posted as the reversal of ${updated.reversalOfDocNo}: stock came back at the original cost and the entry was reversed.`
            : `${updated.docNo} posted: stock issued at the moving average and the cost of sales booked.`
          : action === 'reverse'
            ? `${updated.docNo} opened: submit, approve and post it to put the stock back and reverse the entry.`
            : `${updated.docNo} is now ${updated.status}.`,
      );
    } catch (caught) {
      setError(caught instanceof ApiError ? caught.message : 'Failed to change the delivery');
    } finally {
      setBusy(null);
    }
  };

  return (
    <section className="overflow-hidden rounded-xl border border-slate-200 bg-white">
      <header className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 px-5 py-4">
        <div>
          <h2 className="flex items-center gap-2 text-sm font-semibold text-slate-900">
            {delivery.docNo}
            <DocumentStatusBadge status={delivery.status} />
          </h2>
          <p className="mt-0.5 text-xs text-slate-500">
            {delivery.reversalOfDocNo ? `reversal of ${delivery.reversalOfDocNo} · ` : ''}
            {delivery.orderDocNo} · {delivery.customerCode} · {delivery.customerName} ←{' '}
            {delivery.warehouseCode} · {delivery.deliveryDate}
          </p>
        </div>
        <div className="flex items-center gap-3">
          {delivery.status === 'draft' && canCreate ? (
            <button
              type="button"
              onClick={() => void act('submit')}
              disabled={busy !== null}
              className="rounded-md bg-brand-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-brand-700 disabled:opacity-60"
            >
              {busy === 'submit' ? 'Submitting…' : 'Submit'}
            </button>
          ) : null}
          {delivery.status === 'submitted' && canPost ? (
            <button
              type="button"
              onClick={() => void act('approve')}
              disabled={busy !== null}
              className="rounded-md bg-brand-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-brand-700 disabled:opacity-60"
            >
              {busy === 'approve' ? 'Approving…' : 'Approve'}
            </button>
          ) : null}
          {delivery.status === 'approved' && canPost ? (
            <button
              type="button"
              onClick={() => void act('post')}
              disabled={busy !== null}
              className="rounded-md bg-brand-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-brand-700 disabled:opacity-60"
            >
              {busy === 'post' ? 'Posting…' : 'Post delivery'}
            </button>
          ) : null}
          {delivery.status === 'posted' && canPost ? (
            <button
              type="button"
              onClick={() => void act('reverse')}
              disabled={busy !== null}
              className="rounded-md border border-slate-200 px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-60"
            >
              {busy === 'reverse' ? 'Opening…' : 'Reverse'}
            </button>
          ) : null}
          {(delivery.status === 'draft' ||
            delivery.status === 'submitted' ||
            delivery.status === 'approved') &&
          canCreate ? (
            <button
              type="button"
              onClick={() => void act('cancel')}
              disabled={busy !== null}
              className="rounded-md border border-slate-200 px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-60"
            >
              Cancel delivery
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
            <th className="px-5 py-3 text-right font-medium">Unit price</th>
            <th className="px-5 py-3 text-right font-medium">Tax</th>
            <th className="px-5 py-3 text-right font-medium">Gross</th>
            <th className="px-5 py-3 text-right font-medium">Invoiced</th>
            <th className="px-5 py-3 text-right font-medium">Returned</th>
            <th className="px-5 py-3 text-right font-medium">Unit cost</th>
            <th className="px-5 py-3 text-right font-medium">Cost</th>
          </tr>
        </thead>
        <tbody className="divide-y divide-slate-100">
          {delivery.lines.map((line) => (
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
                {formatMoney(line.taxAmount)}
              </td>
              <td className="px-5 py-3 text-right font-mono text-slate-900">
                {formatMoney(line.grossAmount)}
              </td>
              <td
                className="px-5 py-3 text-right font-mono text-slate-600"
                title={`still uninvoiced: ${trimZeros(line.remainingToInvoice)}`}
              >
                {trimZeros(line.invoicedQuantity)}
              </td>
              <td
                className="px-5 py-3 text-right font-mono text-slate-600"
                title={`still returnable: ${trimZeros(line.remainingToReturn)}`}
              >
                {trimZeros(line.returnedQuantity)}
              </td>
              <td className="px-5 py-3 text-right font-mono text-slate-600">
                {line.unitCost === null ? '—' : formatMoney(line.unitCost)}
              </td>
              <td className="px-5 py-3 text-right font-mono text-slate-900">
                {line.costAmount === null ? '—' : formatMoney(line.costAmount)}
              </td>
            </tr>
          ))}
        </tbody>
        <tfoot className="border-t border-slate-200 bg-slate-50/60 text-sm">
          <tr>
            <td className="px-5 py-3 text-slate-500" colSpan={4}>
              {delivery.note ?? ''}
            </td>
            <td className="px-5 py-3 text-right font-mono font-semibold text-slate-900">
              {formatMoney(delivery.grossAmount)}
            </td>
            <td className="px-5 py-3" />
            <td className="px-5 py-3" />
            <td className="px-5 py-3" />
            <td className="px-5 py-3 text-right font-mono font-semibold text-slate-900">
              {delivery.costAmount === null ? '—' : formatMoney(delivery.costAmount)}
            </td>
          </tr>
        </tfoot>
      </table>
    </section>
  );
}

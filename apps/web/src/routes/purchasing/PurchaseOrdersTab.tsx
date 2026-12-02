import { useQuery, useQueryClient } from '@tanstack/react-query';
import type { ItemView, PartyView, PurchaseOrderView, WarehouseView } from '@wistally/contracts';
import { useState } from 'react';

import { DocumentStatusBadge } from '../../components/DocumentStatusBadge';
import { Spinner } from '../../components/Spinner';
import { ApiError, apiFetch } from '../../lib/api';
import { useAuth } from '../../lib/auth';
import { formatMoney, trimZeros } from '../../lib/format';
import { PurchaseOrderForm } from './PurchaseOrderForm';

type OrderAction = 'submit' | 'approve' | 'cancel';

export function PurchaseOrdersTab() {
  const { can } = useAuth();
  const queryClient = useQueryClient();
  const [formOpen, setFormOpen] = useState(false);
  const [editing, setEditing] = useState<PurchaseOrderView | null>(null);
  const [selected, setSelected] = useState<PurchaseOrderView | null>(null);
  const [flash, setFlash] = useState<string | null>(null);

  const canCreate = can('purchasing.order.create');
  const canApprove = can('purchasing.order.approve');

  const warehouses = useQuery({
    queryKey: ['warehouses'],
    queryFn: () => apiFetch<WarehouseView[]>('/org/warehouses'),
  });
  const suppliers = useQuery({
    queryKey: ['partners', 'suppliers'],
    queryFn: () => apiFetch<PartyView[]>('/party/partners?role=supplier&limit=500'),
  });
  const items = useQuery({
    queryKey: ['items', 'for-purchasing'],
    queryFn: () => apiFetch<ItemView[]>('/catalog/items?limit=500'),
    enabled: formOpen,
  });
  const orders = useQuery({
    queryKey: ['purchase-orders'],
    queryFn: () => apiFetch<PurchaseOrderView[]>('/purchasing/orders?limit=100'),
  });

  const refresh = async (message?: string) => {
    if (message) {
      setFlash(message);
    }
    setFormOpen(false);
    setEditing(null);
    setSelected(null);
    await Promise.all([
      queryClient.invalidateQueries({ queryKey: ['purchase-orders'] }),
      queryClient.invalidateQueries({ queryKey: ['goods-receipts'] }),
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
        <PurchaseOrderForm
          warehouses={warehouses.data ?? []}
          suppliers={suppliers.data ?? []}
          items={items.data ?? []}
          {...(editing ? { initial: editing } : {})}
          onSaved={(message) => void refresh(message)}
          onCancel={() => {
            setFormOpen(false);
            setEditing(null);
          }}
        />
      ) : (
        <div className="flex justify-end">
          {canCreate ? (
            <button
              type="button"
              onClick={() => {
                setFlash(null);
                setSelected(null);
                setEditing(null);
                setFormOpen(true);
              }}
              className="rounded-md bg-brand-600 px-4 py-2 text-sm font-semibold text-white hover:bg-brand-700"
            >
              New purchase order
            </button>
          ) : null}
        </div>
      )}

      {selected ? (
        <PurchaseOrderDetail
          order={selected}
          canCreate={canCreate}
          canApprove={canApprove}
          onEdit={() => {
            setEditing(selected);
            setFormOpen(true);
          }}
          onChanged={(message) => void refresh(message)}
          onClose={() => setSelected(null)}
        />
      ) : null}

      <section className="overflow-hidden rounded-xl border border-slate-200 bg-white">
        {orders.isPending ? (
          <div className="p-6">
            <Spinner label="Loading purchase orders…" />
          </div>
        ) : orders.isError ? (
          <p className="p-6 text-sm text-red-700">
            {orders.error instanceof ApiError
              ? orders.error.message
              : 'Failed to load purchase orders'}
          </p>
        ) : orders.data.length === 0 ? (
          <p className="p-6 text-sm text-slate-500">
            No purchase orders yet. Order goods from a supplier to start the purchasing flow.
          </p>
        ) : (
          <table className="w-full text-sm">
            <thead className="bg-slate-50 text-left text-xs uppercase tracking-wide text-slate-500">
              <tr>
                <th className="px-5 py-3 font-medium">Document</th>
                <th className="px-5 py-3 font-medium">Supplier</th>
                <th className="px-5 py-3 font-medium">Date</th>
                <th className="px-5 py-3 font-medium">Status</th>
                <th className="px-5 py-3 text-right font-medium">Gross</th>
                <th className="px-5 py-3 font-medium" />
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {orders.data.map((order) => (
                <tr key={order.id} className="hover:bg-slate-50/60">
                  <td className="px-5 py-3 font-mono text-slate-900">{order.docNo}</td>
                  <td className="px-5 py-3 text-slate-600">{order.supplierName}</td>
                  <td className="px-5 py-3 text-slate-600">{order.orderDate}</td>
                  <td className="px-5 py-3">
                    <DocumentStatusBadge status={order.status} />
                  </td>
                  <td className="px-5 py-3 text-right font-mono text-slate-900">
                    {formatMoney(order.grossAmount)}
                  </td>
                  <td className="px-5 py-3 text-right">
                    <button
                      type="button"
                      onClick={() => setSelected(order)}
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

function PurchaseOrderDetail({
  order,
  canCreate,
  canApprove,
  onEdit,
  onChanged,
  onClose,
}: {
  readonly order: PurchaseOrderView;
  readonly canCreate: boolean;
  readonly canApprove: boolean;
  readonly onEdit: () => void;
  readonly onChanged: (message: string) => void;
  readonly onClose: () => void;
}) {
  const [busy, setBusy] = useState<OrderAction | null>(null);
  const [error, setError] = useState<string | null>(null);

  const act = async (action: OrderAction) => {
    setError(null);
    setBusy(action);
    try {
      const updated = await apiFetch<PurchaseOrderView>(
        `/purchasing/orders/${order.id}/${action}`,
        { method: 'POST' },
      );
      onChanged(`${updated.docNo} is now ${updated.status}.`);
    } catch (caught) {
      setError(caught instanceof ApiError ? caught.message : 'Failed to change the order');
    } finally {
      setBusy(null);
    }
  };

  return (
    <section className="overflow-hidden rounded-xl border border-slate-200 bg-white">
      <header className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 px-5 py-4">
        <div>
          <h2 className="flex items-center gap-2 text-sm font-semibold text-slate-900">
            {order.docNo}
            <DocumentStatusBadge status={order.status} />
          </h2>
          <p className="mt-0.5 text-xs text-slate-500">
            {order.supplierCode} · {order.supplierName} → {order.warehouseCode} · {order.orderDate}
            {order.expectedDate ? ` · expected ${order.expectedDate}` : ''}
          </p>
        </div>
        <div className="flex items-center gap-3">
          {order.status === 'draft' && canCreate ? (
            <>
              <button
                type="button"
                onClick={onEdit}
                className="text-xs font-medium text-slate-600 hover:text-slate-800"
              >
                Edit
              </button>
              <button
                type="button"
                onClick={() => void act('submit')}
                disabled={busy !== null}
                className="rounded-md bg-brand-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-brand-700 disabled:opacity-60"
              >
                {busy === 'submit' ? 'Submitting…' : 'Submit'}
              </button>
            </>
          ) : null}
          {order.status === 'submitted' && canApprove ? (
            <button
              type="button"
              onClick={() => void act('approve')}
              disabled={busy !== null}
              className="rounded-md bg-brand-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-brand-700 disabled:opacity-60"
            >
              {busy === 'approve' ? 'Approving…' : 'Approve'}
            </button>
          ) : null}
          {(order.status === 'draft' ||
            order.status === 'submitted' ||
            order.status === 'approved') &&
          canCreate ? (
            <button
              type="button"
              onClick={() => void act('cancel')}
              disabled={busy !== null}
              className="rounded-md border border-slate-200 px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-60"
            >
              Cancel order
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
            <th className="px-5 py-3 text-right font-medium">Ordered</th>
            <th className="px-5 py-3 text-right font-medium">Received</th>
            <th className="px-5 py-3 text-right font-medium">Outstanding</th>
            <th className="px-5 py-3 text-right font-medium">Unit price</th>
            <th className="px-5 py-3 text-right font-medium">Tax</th>
            <th className="px-5 py-3 text-right font-medium">Gross</th>
          </tr>
        </thead>
        <tbody className="divide-y divide-slate-100">
          {order.lines.map((line) => (
            <tr key={line.id}>
              <td className="px-5 py-3">
                <p className="font-mono text-slate-900">{line.itemSku}</p>
                <p className="text-xs text-slate-500">{line.itemName}</p>
              </td>
              <td className="px-5 py-3 text-right font-mono text-slate-900">
                {trimZeros(line.quantity)} {line.baseUomCode}
              </td>
              <td className="px-5 py-3 text-right font-mono text-slate-600">
                {trimZeros(line.receivedQuantity)}
              </td>
              <td className="px-5 py-3 text-right font-mono text-slate-900">
                {trimZeros(line.remainingQuantity)}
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
            </tr>
          ))}
        </tbody>
        <tfoot className="border-t border-slate-200 bg-slate-50/60 text-sm">
          <tr>
            <td className="px-5 py-3 text-slate-500" colSpan={5}>
              {order.note ?? ''}
            </td>
            <td className="px-5 py-3 text-right font-mono text-slate-600">
              {formatMoney(order.taxAmount)}
            </td>
            <td className="px-5 py-3 text-right font-mono font-semibold text-slate-900">
              {formatMoney(order.grossAmount)}
            </td>
          </tr>
        </tfoot>
      </table>
    </section>
  );
}

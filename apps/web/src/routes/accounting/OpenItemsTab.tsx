import { useQuery } from '@tanstack/react-query';
import type { OpenItemView } from '@wistally/contracts';

import { Spinner } from '../../components/Spinner';
import { ApiError, apiFetch } from '../../lib/api';
import { formatMicro, sumDecimals } from '../../lib/decimal';
import { formatMoney } from '../../lib/format';

function today(): string {
  return new Date().toISOString().slice(0, 10);
}

export function OpenItemsTab() {
  const items = useQuery({
    queryKey: ['open-items', 'payable'],
    queryFn: () => apiFetch<OpenItemView[]>('/arap/open-items?type=payable&limit=200'),
  });

  const asOf = today();
  const unsettled = (items.data ?? []).filter((item) => item.status !== 'settled');
  const outstanding = sumDecimals(unsettled.map((item) => item.remainingAmount));

  return (
    <div className="space-y-6">
      <p className="text-sm text-slate-500">
        Payables opened by posted invoices. Payments and allocations arrive with the AR/AP
        milestone; until then an item stays whole, and its remaining amount is what the supplier is
        owed.
      </p>

      <section className="overflow-hidden rounded-xl border border-slate-200 bg-white">
        {items.isPending ? (
          <div className="p-6">
            <Spinner label="Loading open items…" />
          </div>
        ) : items.isError ? (
          <p className="p-6 text-sm text-red-700">
            {items.error instanceof ApiError ? items.error.message : 'Failed to load open items'}
          </p>
        ) : items.data.length === 0 ? (
          <p className="p-6 text-sm text-slate-500">
            No payables yet. Post a purchase invoice to open one.
          </p>
        ) : (
          <table className="w-full text-sm">
            <thead className="bg-slate-50 text-left text-xs uppercase tracking-wide text-slate-500">
              <tr>
                <th className="px-5 py-3 font-medium">Supplier</th>
                <th className="px-5 py-3 font-medium">Document</th>
                <th className="px-5 py-3 font-medium">Invoice date</th>
                <th className="px-5 py-3 font-medium">Due</th>
                <th className="px-5 py-3 text-right font-medium">Total</th>
                <th className="px-5 py-3 text-right font-medium">Remaining</th>
                <th className="px-5 py-3 font-medium">Status</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {items.data.map((item) => {
                const overdue = item.status !== 'settled' && item.dueDate < asOf;
                return (
                  <tr key={item.id} className="hover:bg-slate-50/60">
                    <td className="px-5 py-3 text-slate-600">{item.partyName}</td>
                    <td className="px-5 py-3 font-mono text-slate-900">{item.sourceNo}</td>
                    <td className="px-5 py-3 text-slate-600">{item.docDate}</td>
                    <td
                      className={`px-5 py-3 ${overdue ? 'font-medium text-amber-700' : 'text-slate-600'}`}
                    >
                      {item.dueDate}
                      {overdue ? ' · overdue' : ''}
                    </td>
                    <td className="px-5 py-3 text-right font-mono text-slate-600">
                      {formatMoney(item.totalAmount)}
                    </td>
                    <td className="px-5 py-3 text-right font-mono text-slate-900">
                      {formatMoney(item.remainingAmount)}
                    </td>
                    <td className="px-5 py-3 text-slate-600">{item.status}</td>
                  </tr>
                );
              })}
            </tbody>
            <tfoot className="border-t border-slate-200 bg-slate-50/60 text-sm">
              <tr>
                <td className="px-5 py-3 text-slate-500" colSpan={5}>
                  Outstanding {unsettled.length} items
                </td>
                <td className="px-5 py-3 text-right font-mono font-semibold text-slate-900">
                  {outstanding.invalid ? '—' : formatMicro(outstanding.micro)}
                </td>
                <td />
              </tr>
            </tfoot>
          </table>
        )}
      </section>
    </div>
  );
}

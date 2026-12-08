import { useQuery } from '@tanstack/react-query';
import type { AgingView } from '@wistally/contracts';
import { useState } from 'react';

import { Spinner } from '../../components/Spinner';
import { ApiError, apiFetch } from '../../lib/api';
import { formatMoney } from '../../lib/format';

function today(): string {
  return new Date().toISOString().slice(0, 10);
}

type OpenItemType = 'receivable' | 'payable';

const BUCKET_COLUMNS = [
  { key: 'notDue', label: 'Not due' },
  { key: 'due1to30', label: '1–30' },
  { key: 'due31to60', label: '31–60' },
  { key: 'due61to90', label: '61–90' },
  { key: 'over90', label: '90+' },
] as const;

export function AgingTab() {
  const [type, setType] = useState<OpenItemType>('receivable');
  const [asOf, setAsOf] = useState(today());

  const aging = useQuery({
    queryKey: ['aging', type, asOf],
    queryFn: () => apiFetch<AgingView>(`/arap/aging?type=${type}&asOf=${asOf}`),
  });

  const receivable = type === 'receivable';

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div className="flex gap-2">
          {(['receivable', 'payable'] as const).map((option) => (
            <button
              key={option}
              type="button"
              onClick={() => setType(option)}
              className={`rounded-md px-3 py-1.5 text-sm font-medium ${
                type === option
                  ? 'bg-brand-50 text-brand-700'
                  : 'text-slate-500 hover:bg-slate-50 hover:text-slate-700'
              }`}
            >
              {option === 'receivable' ? 'Receivables' : 'Payables'}
            </button>
          ))}
        </div>
        <label className="flex items-center gap-2 text-sm text-slate-600">
          As of
          <input
            type="date"
            value={asOf}
            onChange={(event) => setAsOf(event.target.value)}
            className="rounded-md border border-slate-300 px-3 py-1.5 text-sm outline-none focus:border-brand-500"
          />
        </label>
      </div>

      <p className="text-sm text-slate-500">
        {receivable
          ? 'What customers owe, split by how long past the due date it has been. Totals come from the same open items the allocation screen settles.'
          : 'What is owed to suppliers, split by how long past the due date it has been. Totals come from the same open items the allocation screen settles.'}
      </p>

      <section className="overflow-hidden rounded-xl border border-slate-200 bg-white">
        {aging.isPending ? (
          <div className="p-6">
            <Spinner label="Loading aging…" />
          </div>
        ) : aging.isError ? (
          <p className="p-6 text-sm text-red-700">
            {aging.error instanceof ApiError ? aging.error.message : 'Failed to load aging'}
          </p>
        ) : aging.data.rows.length === 0 ? (
          <p className="p-6 text-sm text-slate-500">Nothing open as of {aging.data.asOf}.</p>
        ) : (
          <table className="w-full text-sm">
            <thead className="bg-slate-50 text-left text-xs uppercase tracking-wide text-slate-500">
              <tr>
                <th className="px-5 py-3 font-medium">{receivable ? 'Customer' : 'Supplier'}</th>
                {BUCKET_COLUMNS.map((bucket) => (
                  <th key={bucket.key} className="px-5 py-3 text-right font-medium">
                    {bucket.label}
                  </th>
                ))}
                <th className="px-5 py-3 text-right font-medium">Total</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {aging.data.rows.map((row) => (
                <tr key={row.partyId} className="hover:bg-slate-50/60">
                  <td className="px-5 py-3 text-slate-600">
                    {row.partyCode} · {row.partyName}
                  </td>
                  {BUCKET_COLUMNS.map((bucket) => (
                    <td key={bucket.key} className="px-5 py-3 text-right font-mono text-slate-600">
                      {formatMoney(row.buckets[bucket.key])}
                    </td>
                  ))}
                  <td className="px-5 py-3 text-right font-mono font-medium text-slate-900">
                    {formatMoney(row.total)}
                  </td>
                </tr>
              ))}
            </tbody>
            <tfoot className="border-t border-slate-200 bg-slate-50/60 text-sm">
              <tr>
                <td className="px-5 py-3 text-slate-500">Total</td>
                {BUCKET_COLUMNS.map((bucket) => (
                  <td
                    key={bucket.key}
                    className="px-5 py-3 text-right font-mono font-semibold text-slate-900"
                  >
                    {formatMoney(aging.data.totals[bucket.key])}
                  </td>
                ))}
                <td className="px-5 py-3 text-right font-mono font-semibold text-slate-900">
                  {formatMoney(aging.data.total)}
                </td>
              </tr>
            </tfoot>
          </table>
        )}
      </section>
    </div>
  );
}

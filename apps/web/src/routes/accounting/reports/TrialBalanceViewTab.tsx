import { useQuery } from '@tanstack/react-query';
import type { TrialBalanceView } from '@wistally/contracts';

import { Spinner } from '../../../components/Spinner';
import { ApiError, apiFetch } from '../../../lib/api';
import { formatDrCr, formatMoney } from '../../../lib/format';

export function TrialBalanceViewTab({
  from,
  to,
}: {
  readonly from: string;
  readonly to: string;
}) {
  const report = useQuery({
    queryKey: ['report-trial-balance', from, to],
    queryFn: () =>
      apiFetch<TrialBalanceView>(
        `/accounting/reports/trial-balance?${new URLSearchParams({ from, to }).toString()}`,
      ),
  });

  if (report.isPending) {
    return <Spinner label="Building the trial balance…" />;
  }
  if (report.isError) {
    return (
      <p className="rounded-md bg-red-50 px-3 py-2 text-sm text-red-700" role="alert">
        {report.error instanceof ApiError
          ? report.error.message
          : 'Failed to load the trial balance'}
      </p>
    );
  }

  const data = report.data;
  const balanced = data.difference === '0.000000';

  return (
    <div className="space-y-6">
      <p
        className={`inline-flex rounded-full px-3 py-1 text-xs font-medium ${
          balanced ? 'bg-emerald-50 text-emerald-700' : 'bg-red-50 text-red-700'
        }`}
      >
        {balanced
          ? 'Balanced: debits equal credits'
          : `Out of balance by ${formatMoney(data.difference)}`}
      </p>

      <section className="overflow-hidden rounded-xl border border-slate-200 bg-white">
        {data.rows.length === 0 ? (
          <p className="p-6 text-sm text-slate-500">
            No postings in this period. Post a journal entry to move the books.
          </p>
        ) : (
          <table className="w-full text-sm">
            <thead className="bg-slate-50 text-left text-xs uppercase tracking-wide text-slate-500">
              <tr>
                <th className="px-5 py-3 font-medium">Code</th>
                <th className="px-5 py-3 font-medium">Account</th>
                <th className="px-5 py-3 text-right font-medium">Debit</th>
                <th className="px-5 py-3 text-right font-medium">Credit</th>
                <th className="px-5 py-3 text-right font-medium">Balance</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {data.rows.map((row) => (
                <tr key={row.accountId} className="hover:bg-slate-50/60">
                  <td className="px-5 py-2 font-mono text-slate-600">{row.accountCode}</td>
                  <td className="px-5 py-2 text-slate-900">{row.accountName}</td>
                  <td className="px-5 py-2 text-right font-mono text-slate-700">
                    {formatMoney(row.debitTotal)}
                  </td>
                  <td className="px-5 py-2 text-right font-mono text-slate-700">
                    {formatMoney(row.creditTotal)}
                  </td>
                  <td className="px-5 py-2 text-right font-mono text-slate-900">
                    {formatDrCr(row.balance)}
                  </td>
                </tr>
              ))}
            </tbody>
            <tfoot className="border-t border-slate-200 bg-slate-50 font-medium text-slate-900">
              <tr>
                <td className="px-5 py-3" colSpan={2}>
                  Totals
                </td>
                <td className="px-5 py-3 text-right font-mono">{formatMoney(data.totalDebit)}</td>
                <td className="px-5 py-3 text-right font-mono">{formatMoney(data.totalCredit)}</td>
                <td
                  className={`px-5 py-3 text-right font-mono ${
                    balanced ? 'text-emerald-700' : 'text-red-700'
                  }`}
                >
                  {formatMoney(data.difference)}
                </td>
              </tr>
            </tfoot>
          </table>
        )}
      </section>

      <p className="text-xs text-slate-500">
        {data.from} to {data.to} · {data.currency} · the balance column is debit minus credit, so a
        credit balance is negative.
      </p>
    </div>
  );
}

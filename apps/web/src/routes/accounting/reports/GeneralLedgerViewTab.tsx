import { useQuery } from '@tanstack/react-query';
import type { AccountView, GeneralLedgerView } from '@wistally/contracts';
import { useState } from 'react';

import { Spinner } from '../../../components/Spinner';
import { ApiError, apiFetch } from '../../../lib/api';
import { formatDrCr, formatMoney } from '../../../lib/format';

export function GeneralLedgerViewTab({
  from,
  to,
}: {
  readonly from: string;
  readonly to: string;
}) {
  const [accountId, setAccountId] = useState('');

  const accounts = useQuery({
    queryKey: ['accounts'],
    queryFn: () => apiFetch<AccountView[]>('/accounting/accounts'),
  });

  const report = useQuery({
    queryKey: ['report-general-ledger', accountId, from, to],
    queryFn: () =>
      apiFetch<GeneralLedgerView>(
        `/accounting/reports/general-ledger?${new URLSearchParams({
          accountId,
          from,
          to,
        }).toString()}`,
      ),
    enabled: accountId !== '',
  });

  // Only leaf accounts receive postings, so only they have a ledger.
  const leaves = (accounts.data ?? []).filter((account) => account.isLeaf);

  return (
    <div className="space-y-6">
      <label className="block space-y-1">
        <span className="text-xs font-medium uppercase tracking-wide text-slate-500">Account</span>
        <select
          aria-label="Account"
          value={accountId}
          onChange={(event) => setAccountId(event.target.value)}
          className="w-full max-w-md rounded-md border border-slate-300 px-3 py-2 text-sm outline-none focus:border-brand-500"
        >
          <option value="">Choose a postable account…</option>
          {leaves.map((account) => (
            <option key={account.id} value={account.id}>
              {account.code} · {account.name}
            </option>
          ))}
        </select>
      </label>

      {accountId === '' ? (
        <p className="text-sm text-slate-500">Pick an account to read its ledger.</p>
      ) : report.isPending ? (
        <Spinner label="Loading the ledger…" />
      ) : report.isError ? (
        <p className="rounded-md bg-red-50 px-3 py-2 text-sm text-red-700" role="alert">
          {report.error instanceof ApiError ? report.error.message : 'Failed to load the ledger'}
        </p>
      ) : (
        <section className="overflow-hidden rounded-xl border border-slate-200 bg-white">
          <header className="flex flex-wrap items-baseline justify-between gap-2 bg-slate-50 px-5 py-3">
            <h3 className="text-sm font-semibold text-slate-900">
              <span className="font-mono text-slate-600">{report.data.accountCode}</span>{' '}
              {report.data.accountName}
            </h3>
            <span className="text-xs text-slate-500">
              {report.data.from} to {report.data.to} · {report.data.currency}
            </span>
          </header>

          <table className="w-full text-sm">
            <thead className="text-left text-xs uppercase tracking-wide text-slate-500">
              <tr>
                <th className="px-5 py-2 font-medium">Document</th>
                <th className="px-5 py-2 font-medium">Date</th>
                <th className="px-5 py-2 font-medium">Description</th>
                <th className="px-5 py-2 text-right font-medium">Debit</th>
                <th className="px-5 py-2 text-right font-medium">Credit</th>
                <th className="px-5 py-2 text-right font-medium">Running</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              <tr className="bg-slate-50/60 text-slate-600">
                <td className="px-5 py-2" colSpan={5}>
                  Opening balance
                </td>
                <td className="px-5 py-2 text-right font-mono text-slate-900">
                  {formatDrCr(report.data.openingBalance)}
                </td>
              </tr>
              {report.data.rows.length === 0 ? (
                <tr>
                  <td className="px-5 py-4 text-slate-500" colSpan={6}>
                    No postings in this period.
                  </td>
                </tr>
              ) : (
                report.data.rows.map((line) => (
                  <tr
                    key={`${line.journalEntryId}-${line.lineNo}`}
                    className="hover:bg-slate-50/60"
                  >
                    <td className="px-5 py-2 font-mono text-slate-700">{line.docNo ?? '—'}</td>
                    <td className="px-5 py-2 text-slate-600">{line.entryDate}</td>
                    <td className="px-5 py-2 text-slate-900">{line.memo}</td>
                    <td className="px-5 py-2 text-right font-mono text-slate-700">
                      {isZero(line.debit) ? '' : formatMoney(line.debit)}
                    </td>
                    <td className="px-5 py-2 text-right font-mono text-slate-700">
                      {isZero(line.credit) ? '' : formatMoney(line.credit)}
                    </td>
                    <td className="px-5 py-2 text-right font-mono text-slate-900">
                      {formatDrCr(line.runningBalance)}
                    </td>
                  </tr>
                ))
              )}
            </tbody>
            <tfoot className="border-t border-slate-200 bg-slate-50 font-medium text-slate-900">
              <tr>
                <td className="px-5 py-3" colSpan={5}>
                  Closing balance
                </td>
                <td className="px-5 py-3 text-right font-mono">
                  {formatDrCr(report.data.closingBalance)}
                </td>
              </tr>
            </tfoot>
          </table>
        </section>
      )}
    </div>
  );
}

/** "0.000000" and "-0.000000" both mean "nothing on this side". */
function isZero(value: string): boolean {
  return !/[1-9]/.test(value);
}

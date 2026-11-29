import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { ClosePeriodResponse, FiscalPeriodView } from '@wistally/contracts';
import { useState } from 'react';

import { Spinner } from '../../../components/Spinner';
import { ApiError, apiFetch } from '../../../lib/api';
import { useAuth } from '../../../lib/auth';
import { ClosePeriodDialog } from './ClosePeriodDialog';

const STATUS_BADGES: Record<FiscalPeriodView['status'], string> = {
  open: 'bg-sky-50 text-sky-700',
  closed: 'bg-emerald-50 text-emerald-700',
  locked: 'bg-slate-100 text-slate-600',
};

const MONTHS = [
  'January',
  'February',
  'March',
  'April',
  'May',
  'June',
  'July',
  'August',
  'September',
  'October',
  'November',
  'December',
];

function periodLabel(period: FiscalPeriodView): string {
  return `${MONTHS[period.periodNo - 1] ?? `Period ${period.periodNo}`} ${period.fiscalYear}`;
}

export function PeriodsTab() {
  const { can } = useAuth();
  const queryClient = useQueryClient();
  const [closing, setClosing] = useState<FiscalPeriodView | null>(null);
  const [flash, setFlash] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);

  const canClose = can('org.period.close');

  const periods = useQuery({
    queryKey: ['fiscal-periods'],
    queryFn: () => apiFetch<FiscalPeriodView[]>('/org/periods'),
  });

  const closePeriod = useMutation({
    mutationFn: (period: FiscalPeriodView) =>
      apiFetch<ClosePeriodResponse>(`/org/periods/${period.id}/close`, {
        method: 'POST',
        body: JSON.stringify({ version: 1 }),
      }),
    onSuccess: async (result) => {
      setClosing(null);
      setActionError(null);
      const entryCount = result.entries.length;
      setFlash(
        entryCount === 0
          ? `${periodLabel(result.period)} closed. Nothing to roll over.`
          : `${periodLabel(result.period)} closed with ${entryCount} closing ${entryCount === 1 ? 'entry' : 'entries'}.`,
      );
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ['fiscal-periods'] }),
        queryClient.invalidateQueries({ queryKey: ['journal-entries'] }),
        queryClient.invalidateQueries({ queryKey: ['report-trial-balance'] }),
        queryClient.invalidateQueries({ queryKey: ['report-balance-sheet'] }),
        queryClient.invalidateQueries({ queryKey: ['report-income-statement'] }),
        queryClient.invalidateQueries({ queryKey: ['report-general-ledger'] }),
      ]);
    },
    onError: (error) => {
      setActionError(error instanceof ApiError ? error.message : 'The period could not be closed');
    },
  });

  return (
    <div className="space-y-6">
      {flash ? (
        <output className="block rounded-md bg-emerald-50 px-3 py-2 text-sm text-emerald-800">
          {flash}
        </output>
      ) : null}

      {actionError ? (
        <p className="rounded-md bg-red-50 px-3 py-2 text-sm text-red-700" role="alert">
          {actionError}
        </p>
      ) : null}

      {closing ? (
        <ClosePeriodDialog
          period={closing}
          busy={closePeriod.isPending}
          onConfirm={() => closePeriod.mutate(closing)}
          onCancel={() => {
            setClosing(null);
            setActionError(null);
          }}
        />
      ) : null}

      <p className="text-sm text-slate-500">
        Closing a period zeroes its revenue and expense accounts into the current year profit
        account. Closing the last period of a fiscal year also moves that profit into retained
        earnings. A closed period accepts no further postings, and there is no way to reopen it:
        corrections are reversing entries dated into the current open period.
      </p>

      <section className="overflow-hidden rounded-xl border border-slate-200 bg-white">
        {periods.isPending ? (
          <div className="p-6">
            <Spinner label="Loading fiscal periods…" />
          </div>
        ) : periods.isError ? (
          <p className="p-6 text-sm text-red-700">
            {periods.error instanceof ApiError
              ? periods.error.message
              : 'Failed to load fiscal periods'}
          </p>
        ) : periods.data.length === 0 ? (
          <p className="p-6 text-sm text-slate-500">
            No fiscal periods exist yet. They are created when the company is set up.
          </p>
        ) : (
          <table className="w-full text-sm">
            <thead className="bg-slate-50 text-left text-xs uppercase tracking-wide text-slate-500">
              <tr>
                <th className="px-5 py-3 font-medium">Period</th>
                <th className="px-5 py-3 font-medium">From</th>
                <th className="px-5 py-3 font-medium">To</th>
                <th className="px-5 py-3 font-medium">Status</th>
                <th className="px-5 py-3 font-medium" />
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {periods.data.map((period) => {
                const blockedReason =
                  period.closeBlockedBy !== null
                    ? `Close ${period.closeBlockedBy} first`
                    : period.status !== 'open'
                      ? 'Already closed'
                      : null;
                return (
                  <tr key={period.id} className={period.isCurrent ? 'bg-brand-50/40' : undefined}>
                    <td className="px-5 py-3 text-slate-900">
                      {periodLabel(period)}
                      {period.isCurrent ? (
                        <span className="ml-2 rounded-full bg-brand-100 px-2 py-0.5 text-xs font-medium text-brand-700">
                          Current
                        </span>
                      ) : null}
                    </td>
                    <td className="px-5 py-3 font-mono text-slate-600">{period.startDate}</td>
                    <td className="px-5 py-3 font-mono text-slate-600">{period.endDate}</td>
                    <td className="px-5 py-3">
                      <span
                        className={`inline-flex rounded-full px-2 py-0.5 text-xs font-medium ${
                          STATUS_BADGES[period.status]
                        }`}
                      >
                        {period.status}
                      </span>
                    </td>
                    <td className="px-5 py-3 text-right">
                      {canClose ? (
                        <button
                          type="button"
                          disabled={blockedReason !== null}
                          title={blockedReason ?? undefined}
                          onClick={() => {
                            setFlash(null);
                            setActionError(null);
                            setClosing(period);
                          }}
                          className="rounded-md border border-slate-300 px-3 py-1 text-xs font-medium text-slate-700 transition hover:bg-slate-50 disabled:cursor-not-allowed disabled:opacity-40"
                        >
                          Close period
                        </button>
                      ) : null}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        )}
      </section>
    </div>
  );
}

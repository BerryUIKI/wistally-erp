import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { ReconciliationReportView } from '@wistally/contracts';
import { useState } from 'react';

import { ApiError, apiFetch } from '../lib/api';
import { useAuth } from '../lib/auth';
import { formatDateTime } from '../lib/format';
import { Spinner } from './Spinner';

const QUERY_KEY = ['reconciliation', 'latest'];

function StatusDot({ status }: { status: 'passed' | 'failed' }) {
  return (
    <span
      className={`mt-1.5 h-2 w-2 shrink-0 rounded-full ${
        status === 'passed' ? 'bg-emerald-500' : 'bg-red-500'
      }`}
    />
  );
}

export function SystemHealthCard() {
  const { can } = useAuth();
  const queryClient = useQueryClient();
  const [error, setError] = useState<string | null>(null);

  const canView = can('accounting.reconciliation.view');
  const canRun = can('accounting.reconciliation.run');

  const report = useQuery({
    queryKey: QUERY_KEY,
    queryFn: () => apiFetch<ReconciliationReportView | null>('/accounting/reconciliation/latest'),
    enabled: canView,
  });

  const run = useMutation({
    mutationFn: () =>
      apiFetch<ReconciliationReportView>('/accounting/reconciliation/run', {
        method: 'POST',
      }),
    onSuccess: (fresh) => {
      setError(null);
      queryClient.setQueryData(QUERY_KEY, fresh);
    },
    onError: (caught) => {
      setError(caught instanceof ApiError ? caught.message : 'Failed to run the integrity checks');
    },
  });

  if (!canView) {
    return null;
  }

  const current = run.data ?? report.data ?? null;

  return (
    <section className="overflow-hidden rounded-xl border border-slate-200 bg-white">
      <header className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 px-5 py-4">
        <div>
          <h2 className="flex items-center gap-2 text-sm font-semibold text-slate-900">
            System health
            {current ? (
              <span
                className={`rounded-full px-2 py-0.5 text-xs font-medium ${
                  current.status === 'passed'
                    ? 'bg-emerald-50 text-emerald-700'
                    : 'bg-red-50 text-red-700'
                }`}
              >
                {current.status === 'passed' ? 'All checks passed' : 'Checks failed'}
              </span>
            ) : (
              <span className="rounded-full bg-slate-100 px-2 py-0.5 text-xs font-medium text-slate-600">
                Not run yet
              </span>
            )}
          </h2>
          <p className="mt-0.5 text-xs text-slate-500">
            {current
              ? `Last run ${formatDateTime(current.runAt)} · ${current.trigger} · ${current.runBy} · ${current.durationMs} ms`
              : 'The nightly job checks the books; run it now to see the current state.'}
          </p>
        </div>
        {canRun ? (
          <button
            type="button"
            onClick={() => run.mutate()}
            disabled={run.isPending}
            className="rounded-md bg-brand-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-brand-700 disabled:opacity-60"
          >
            {run.isPending ? 'Running…' : 'Run now'}
          </button>
        ) : null}
      </header>

      {error ? (
        <p
          className="border-b border-red-100 bg-red-50 px-5 py-2 text-sm text-red-700"
          role="alert"
        >
          {error}
        </p>
      ) : null}

      {report.isPending ? (
        <div className="p-5">
          <Spinner label="Loading the last run…" />
        </div>
      ) : !current ? (
        <p className="px-5 py-4 text-sm text-slate-500">
          No reconciliation has run for this company yet.
        </p>
      ) : (
        <ul className="divide-y divide-slate-100">
          {current.checks.map((check) => (
            <li key={check.key} className="flex gap-3 px-5 py-3">
              <StatusDot status={check.status} />
              <div className="min-w-0 flex-1">
                <div className="flex flex-wrap items-baseline justify-between gap-2">
                  <p className="text-sm font-medium text-slate-900">{check.title}</p>
                  <p className="font-mono text-xs text-slate-500">
                    {check.expected === check.observed
                      ? check.expected
                      : `expected ${check.expected} · observed ${check.observed}`}
                  </p>
                </div>
                {check.status === 'failed' ? (
                  <div className="mt-1 space-y-1">
                    {check.difference !== null ? (
                      <p className="text-xs text-red-700">Difference {check.difference}</p>
                    ) : null}
                    {check.details.length > 0 ? (
                      <ul className="space-y-0.5 text-xs text-slate-600">
                        {check.details.map((detail) => (
                          <li key={detail} className="font-mono">
                            {detail}
                          </li>
                        ))}
                      </ul>
                    ) : null}
                  </div>
                ) : null}
              </div>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

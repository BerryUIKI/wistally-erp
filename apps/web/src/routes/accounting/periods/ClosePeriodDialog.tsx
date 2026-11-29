import { useQuery } from '@tanstack/react-query';
import type { FiscalPeriodView, IncomeStatementView } from '@wistally/contracts';

import { Spinner } from '../../../components/Spinner';
import { ApiError, apiFetch } from '../../../lib/api';
import { formatMoney } from '../../../lib/format';

/**
 * Confirms a close after showing what it will do.
 *
 * The preview is the ordinary income statement for the period, which is the
 * same figure the close rolls over, so an accountant can check the number
 * before committing to an irreversible action.
 */
export function ClosePeriodDialog({
  period,
  busy,
  onConfirm,
  onCancel,
}: {
  readonly period: FiscalPeriodView;
  readonly busy: boolean;
  readonly onConfirm: () => void;
  readonly onCancel: () => void;
}) {
  const preview = useQuery({
    queryKey: ['report-income-statement', period.startDate, period.endDate],
    queryFn: () =>
      apiFetch<IncomeStatementView>(
        `/accounting/reports/income-statement?${new URLSearchParams({
          from: period.startDate,
          to: period.endDate,
        }).toString()}`,
      ),
  });

  return (
    <section className="space-y-4 rounded-xl border border-amber-300 bg-amber-50/60 p-5">
      <header>
        <h3 className="text-sm font-semibold text-slate-900">
          Close {period.fiscalYear}-{String(period.periodNo).padStart(2, '0')}?
        </h3>
        <p className="mt-1 text-xs text-slate-600">
          This posts the closing entries dated {period.endDate}. It cannot be undone: a closed
          period takes no further postings.
        </p>
      </header>

      {preview.isPending ? (
        <Spinner label="Reading the period's result…" />
      ) : preview.isError ? (
        <p className="text-sm text-red-700" role="alert">
          {preview.error instanceof ApiError
            ? preview.error.message
            : 'Could not read the period result'}
        </p>
      ) : (
        <dl className="flex flex-wrap gap-x-8 gap-y-2 text-sm">
          <div>
            <dt className="text-xs uppercase tracking-wide text-slate-500">Revenue</dt>
            <dd className="font-mono text-slate-900">{formatMoney(preview.data.revenue.total)}</dd>
          </div>
          <div>
            <dt className="text-xs uppercase tracking-wide text-slate-500">Expenses</dt>
            <dd className="font-mono text-slate-900">{formatMoney(preview.data.expenses.total)}</dd>
          </div>
          <div>
            <dt className="text-xs uppercase tracking-wide text-slate-500">Result</dt>
            <dd
              className={`font-mono font-semibold ${
                preview.data.netProfit.startsWith('-') ? 'text-red-700' : 'text-slate-900'
              }`}
            >
              {formatMoney(preview.data.netProfit)}
            </dd>
          </div>
        </dl>
      )}

      <div className="flex gap-3">
        <button
          type="button"
          disabled={busy || preview.isPending || preview.isError}
          onClick={onConfirm}
          className="rounded-md bg-amber-600 px-4 py-2 text-sm font-semibold text-white transition hover:bg-amber-700 disabled:cursor-not-allowed disabled:opacity-50"
        >
          {busy ? 'Closing…' : 'Close the period'}
        </button>
        <button
          type="button"
          disabled={busy}
          onClick={onCancel}
          className="rounded-md border border-slate-300 px-4 py-2 text-sm font-medium text-slate-700 transition hover:bg-white disabled:opacity-50"
        >
          Cancel
        </button>
      </div>
    </section>
  );
}

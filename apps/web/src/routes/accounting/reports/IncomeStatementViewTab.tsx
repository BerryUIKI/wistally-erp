import { useQuery } from '@tanstack/react-query';
import type { IncomeStatementView } from '@wistally/contracts';

import { Spinner } from '../../../components/Spinner';
import { ApiError, apiFetch } from '../../../lib/api';
import { formatMoney } from '../../../lib/format';
import { ReportSectionTable } from './ReportSectionTable';

export function IncomeStatementViewTab({
  from,
  to,
}: {
  readonly from: string;
  readonly to: string;
}) {
  const report = useQuery({
    queryKey: ['report-income-statement', from, to],
    queryFn: () =>
      apiFetch<IncomeStatementView>(
        `/accounting/reports/income-statement?${new URLSearchParams({ from, to }).toString()}`,
      ),
  });

  if (report.isPending) {
    return <Spinner label="Building the income statement…" />;
  }
  if (report.isError) {
    return (
      <p className="rounded-md bg-red-50 px-3 py-2 text-sm text-red-700" role="alert">
        {report.error instanceof ApiError
          ? report.error.message
          : 'Failed to load the income statement'}
      </p>
    );
  }

  const data = report.data;
  const loss = data.netProfit.startsWith('-');

  return (
    <div className="space-y-6">
      <ReportSectionTable title="Revenue" section={data.revenue} currency={data.currency} />
      <ReportSectionTable title="Expenses" section={data.expenses} currency={data.currency} />

      <div className="flex flex-wrap items-baseline gap-6 rounded-xl border border-slate-200 bg-slate-50 px-5 py-4">
        <div>
          <p className="text-xs uppercase tracking-wide text-slate-500">
            {loss ? 'Net loss' : 'Net profit'}
          </p>
          <p
            className={`font-mono text-lg font-semibold ${
              loss ? 'text-red-700' : 'text-slate-900'
            }`}
          >
            {formatMoney(loss ? data.netProfit.slice(1) : data.netProfit)}
          </p>
        </div>
        <div className="text-xs text-slate-500">
          {data.from} to {data.to}
        </div>
      </div>
    </div>
  );
}

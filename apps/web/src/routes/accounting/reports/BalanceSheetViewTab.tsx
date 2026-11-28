import { useQuery } from '@tanstack/react-query';
import type { BalanceSheetView } from '@wistally/contracts';

import { Spinner } from '../../../components/Spinner';
import { ApiError, apiFetch } from '../../../lib/api';
import { formatMoney } from '../../../lib/format';
import { ReportSectionTable } from './ReportSectionTable';

export function BalanceSheetViewTab({ asOf }: { readonly asOf: string }) {
  const report = useQuery({
    queryKey: ['report-balance-sheet', asOf],
    queryFn: () =>
      apiFetch<BalanceSheetView>(
        `/accounting/reports/balance-sheet?${new URLSearchParams({ asOf }).toString()}`,
      ),
  });

  if (report.isPending) {
    return <Spinner label="Building the balance sheet…" />;
  }
  if (report.isError) {
    return (
      <p className="rounded-md bg-red-50 px-3 py-2 text-sm text-red-700" role="alert">
        {report.error instanceof ApiError
          ? report.error.message
          : 'Failed to load the balance sheet'}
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
          ? 'Assets = Liabilities + Equity'
          : `Out of balance by ${formatMoney(data.difference)}`}
      </p>

      <ReportSectionTable title="Assets" section={data.assets} currency={data.currency} />
      <ReportSectionTable title="Liabilities" section={data.liabilities} currency={data.currency} />
      <ReportSectionTable
        title="Equity"
        section={data.equity}
        currency={data.currency}
        note={
          data.unclosedProfit === '0.000000'
            ? undefined
            : 'Includes profit and loss not yet rolled into Current year profit by a period close.'
        }
      />

      <div className="flex flex-wrap gap-6 rounded-xl border border-slate-200 bg-slate-50 px-5 py-4 text-sm">
        <Figure label="Total liabilities and equity" value={data.totalLiabilitiesAndEquity} />
        <Figure label="Assets" value={data.assets.total} />
        <Figure label="Difference" value={data.difference} emphasis={!balanced} />
      </div>
    </div>
  );
}

function Figure({
  label,
  value,
  emphasis,
}: {
  readonly label: string;
  readonly value: string;
  readonly emphasis?: boolean;
}) {
  return (
    <div>
      <p className="text-xs uppercase tracking-wide text-slate-500">{label}</p>
      <p className={`font-mono ${emphasis ? 'text-red-700' : 'text-slate-900'}`}>
        {formatMoney(value)}
      </p>
    </div>
  );
}

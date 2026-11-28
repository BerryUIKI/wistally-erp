import { useState } from 'react';

import { BalanceSheetViewTab } from './BalanceSheetViewTab';
import { GeneralLedgerViewTab } from './GeneralLedgerViewTab';
import { IncomeStatementViewTab } from './IncomeStatementViewTab';
import { TrialBalanceViewTab } from './TrialBalanceViewTab';

const VIEWS = [
  { id: 'trial', label: 'Trial balance' },
  { id: 'ledger', label: 'General ledger' },
  { id: 'balance', label: 'Balance sheet' },
  { id: 'income', label: 'Income statement' },
] as const;

type ViewId = (typeof VIEWS)[number]['id'];

/** First and last day of the current month, in the browser's local calendar. */
function currentMonth(): { from: string; to: string } {
  const now = new Date();
  const pad = (value: number) => String(value).padStart(2, '0');
  const year = now.getFullYear();
  const month = pad(now.getMonth() + 1);
  const last = new Date(year, now.getMonth() + 1, 0).getDate();
  return {
    from: `${year}-${month}-01`,
    to: `${year}-${month}-${pad(last)}`,
  };
}

export function ReportsTab() {
  const [active, setActive] = useState<ViewId>('trial');
  const [from, setFrom] = useState(() => currentMonth().from);
  const [to, setTo] = useState(() => currentMonth().to);

  const rangeInvalid = from > to;

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end gap-4">
        <label className="space-y-1">
          <span className="block text-xs font-medium uppercase tracking-wide text-slate-500">
            From
          </span>
          <input
            aria-label="From date"
            type="date"
            value={from}
            max={to}
            onChange={(event) => setFrom(event.target.value)}
            className="rounded-md border border-slate-300 px-3 py-2 text-sm outline-none focus:border-brand-500"
          />
        </label>
        <label className="space-y-1">
          <span className="block text-xs font-medium uppercase tracking-wide text-slate-500">
            {active === 'balance' ? 'As of' : 'To'}
          </span>
          <input
            aria-label={active === 'balance' ? 'As-of date' : 'To date'}
            type="date"
            value={to}
            min={active === 'balance' ? undefined : from}
            onChange={(event) => setTo(event.target.value)}
            className="rounded-md border border-slate-300 px-3 py-2 text-sm outline-none focus:border-brand-500"
          />
        </label>
        {rangeInvalid && active !== 'balance' ? (
          <p className="pb-2 text-sm text-red-700" role="alert">
            The start date is after the end date.
          </p>
        ) : null}
      </div>

      <nav className="flex gap-1 border-b border-slate-200">
        {VIEWS.map((view) => (
          <button
            key={view.id}
            type="button"
            onClick={() => setActive(view.id)}
            className={`-mb-px border-b-2 px-3 py-2 text-sm font-medium transition ${
              active === view.id
                ? 'border-brand-600 text-brand-700'
                : 'border-transparent text-slate-500 hover:text-slate-700'
            }`}
          >
            {view.label}
          </button>
        ))}
      </nav>

      {rangeInvalid && active !== 'balance' ? (
        <p className="text-sm text-slate-500">Fix the dates to run the report.</p>
      ) : (
        <>
          {active === 'trial' ? <TrialBalanceViewTab from={from} to={to} /> : null}
          {active === 'ledger' ? <GeneralLedgerViewTab from={from} to={to} /> : null}
          {active === 'balance' ? <BalanceSheetViewTab asOf={to} /> : null}
          {active === 'income' ? <IncomeStatementViewTab from={from} to={to} /> : null}
        </>
      )}
    </div>
  );
}

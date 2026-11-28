import type { ReportSectionView } from '@wistally/contracts';

import { formatMoney } from '../../../lib/format';

/**
 * One block of a financial statement: its lines, then its total.
 *
 * The section arrives with its own total, computed server-side from the exact
 * decimals; the browser only formats it, so a rounded display can never make
 * the figures disagree.
 */
export function ReportSectionTable({
  title,
  section,
  currency,
  note,
}: {
  readonly title: string;
  readonly section: ReportSectionView;
  readonly currency: string;
  readonly note?: string | undefined;
}) {
  return (
    <section className="overflow-hidden rounded-xl border border-slate-200 bg-white">
      <header className="flex items-baseline justify-between bg-slate-50 px-5 py-3">
        <h3 className="text-sm font-semibold text-slate-900">{title}</h3>
        <span className="text-xs uppercase tracking-wide text-slate-500">{currency}</span>
      </header>

      {section.rows.length === 0 ? (
        <p className="px-5 py-4 text-sm text-slate-500">Nothing to report.</p>
      ) : (
        <table className="w-full text-sm">
          <thead className="text-left text-xs uppercase tracking-wide text-slate-500">
            <tr>
              <th className="px-5 py-2 font-medium">Code</th>
              <th className="px-5 py-2 font-medium">Account</th>
              <th className="px-5 py-2 text-right font-medium">Amount</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {section.rows.map((row, index) => (
              <tr key={row.accountId ?? `derived-${index}`}>
                <td className="px-5 py-2 font-mono text-slate-600">{row.code}</td>
                <td className="px-5 py-2 text-slate-900">{row.name}</td>
                <td className="px-5 py-2 text-right font-mono text-slate-900">
                  {formatMoney(row.amount)}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}

      <footer className="flex items-baseline justify-between border-t border-slate-200 px-5 py-3">
        <span className="text-sm font-medium text-slate-700">
          Total {title.toLowerCase()}
          {note ? <span className="ml-2 text-xs text-slate-500">{note}</span> : null}
        </span>
        <span className="font-mono text-sm font-semibold text-slate-900">
          {formatMoney(section.total)}
        </span>
      </footer>
    </section>
  );
}

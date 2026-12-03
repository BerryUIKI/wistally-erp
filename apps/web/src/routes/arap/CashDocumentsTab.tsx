import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';

import { DocumentStatusBadge } from '../../components/DocumentStatusBadge';
import { Spinner } from '../../components/Spinner';
import { ApiError, apiFetch } from '../../lib/api';
import { useAuth } from '../../lib/auth';
import { formatMoney } from '../../lib/format';
import { CashDocumentDetail } from './CashDocumentDetail';
import { CashDocumentForm } from './CashDocumentForm';
import {
  CASH_DIRECTIONS,
  type CashDirection,
  type CashDocumentView,
  toCashRow,
} from './cash-document-config';

export function CashDocumentsTab({ direction }: { readonly direction: CashDirection }) {
  const config = CASH_DIRECTIONS[direction];
  const { can } = useAuth();
  const queryClient = useQueryClient();
  const [formOpen, setFormOpen] = useState(false);
  const [selected, setSelected] = useState<CashDocumentView | null>(null);
  const [flash, setFlash] = useState<string | null>(null);

  const canCreate = can(config.createPermission);
  const canPost = can(config.postPermission);

  const documents = useQuery({
    queryKey: [config.nounPlural],
    queryFn: () => apiFetch<CashDocumentView[]>(`${config.path}?limit=200`),
  });

  const invalidate = async (message: string) => {
    setFlash(message);
    await Promise.all([
      queryClient.invalidateQueries({ queryKey: [config.nounPlural] }),
      queryClient.invalidateQueries({ queryKey: ['open-items'] }),
      queryClient.invalidateQueries({ queryKey: ['journal-entries'] }),
    ]);
  };

  const saved = async (message: string) => {
    setFormOpen(false);
    setSelected(null);
    await invalidate(message);
  };

  return (
    <div className="space-y-6">
      {flash ? (
        <output className="block rounded-md bg-emerald-50 px-3 py-2 text-sm text-emerald-800">
          {flash}
        </output>
      ) : null}

      {formOpen ? (
        <CashDocumentForm
          direction={direction}
          onSaved={(message) => void saved(message)}
          onCancel={() => setFormOpen(false)}
        />
      ) : (
        <div className="flex justify-end">
          {canCreate ? (
            <button
              type="button"
              onClick={() => {
                setFlash(null);
                setSelected(null);
                setFormOpen(true);
              }}
              className="rounded-md bg-brand-600 px-4 py-2 text-sm font-semibold text-white hover:bg-brand-700"
            >
              New {config.noun}
            </button>
          ) : null}
        </div>
      )}

      {selected ? (
        <CashDocumentDetail
          direction={direction}
          document={selected}
          canCreate={canCreate}
          canPost={canPost}
          onUpdated={(updated, message) => {
            setSelected(updated);
            void invalidate(message);
          }}
          onClose={() => setSelected(null)}
        />
      ) : null}

      <section className="overflow-hidden rounded-xl border border-slate-200 bg-white">
        {documents.isPending ? (
          <div className="p-6">
            <Spinner label={`Loading ${config.nounPlural}…`} />
          </div>
        ) : documents.isError ? (
          <p className="p-6 text-sm text-red-700">
            {documents.error instanceof ApiError
              ? documents.error.message
              : `Failed to load ${config.nounPlural}`}
          </p>
        ) : documents.data.length === 0 ? (
          <p className="p-6 text-sm text-slate-500">
            No {config.nounPlural} yet.{' '}
            {config.noun === 'receipt'
              ? 'Record a customer payment to start settling invoices.'
              : 'Record a supplier payment to start settling bills.'}
          </p>
        ) : (
          <table className="w-full text-sm">
            <thead className="bg-slate-50 text-left text-xs uppercase tracking-wide text-slate-500">
              <tr>
                <th className="px-5 py-3 font-medium">Document</th>
                <th className="px-5 py-3 font-medium">{config.partyLabel}</th>
                <th className="px-5 py-3 font-medium">Date</th>
                <th className="px-5 py-3 font-medium">Method</th>
                <th className="px-5 py-3 text-right font-medium">Amount</th>
                <th className="px-5 py-3 text-right font-medium">Allocated</th>
                <th className="px-5 py-3 font-medium">Status</th>
                <th className="px-5 py-3 font-medium" />
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {documents.data.map((document) => {
                const row = toCashRow(document);
                return (
                  <tr key={row.id} className="hover:bg-slate-50/60">
                    <td className="px-5 py-3">
                      <p className="font-mono text-slate-900">{row.docNo}</p>
                      {row.reversalOfDocNo ? (
                        <p className="text-xs text-slate-500">reversal of {row.reversalOfDocNo}</p>
                      ) : null}
                    </td>
                    <td className="px-5 py-3 text-slate-600">{row.partyName}</td>
                    <td className="px-5 py-3 text-slate-600">{row.date}</td>
                    <td className="px-5 py-3 capitalize text-slate-600">{row.method}</td>
                    <td className="px-5 py-3 text-right font-mono text-slate-900">
                      {formatMoney(row.amount)}
                    </td>
                    <td className="px-5 py-3 text-right font-mono text-slate-600">
                      {formatMoney(row.allocatedAmount)}
                    </td>
                    <td className="px-5 py-3">
                      <DocumentStatusBadge status={row.status} />
                    </td>
                    <td className="px-5 py-3 text-right">
                      <button
                        type="button"
                        onClick={() => setSelected(document)}
                        className="text-xs font-medium text-slate-500 hover:text-slate-700"
                      >
                        Open
                      </button>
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

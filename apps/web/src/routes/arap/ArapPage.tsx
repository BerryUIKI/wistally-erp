import { useState } from 'react';

import { useAuth } from '../../lib/auth';
import { AgingTab } from './AgingTab';
import { CashDocumentsTab } from './CashDocumentsTab';
import { OpenItemsTab } from './OpenItemsTab';

const TABS = [
  { id: 'open-items', label: 'Open items', permission: 'arap.openitem.view' },
  { id: 'aging', label: 'Aging', permission: 'arap.openitem.view' },
  { id: 'receipts', label: 'Receipts', permission: 'arap.receipt.view' },
  { id: 'payments', label: 'Payments', permission: 'arap.payment.view' },
] as const;

type TabId = (typeof TABS)[number]['id'];

export function ArapPage() {
  const { can } = useAuth();
  const [active, setActive] = useState<TabId>('open-items');

  const visible = TABS.filter((tab) => can(tab.permission));
  const current = visible.some((tab) => tab.id === active) ? active : visible[0]?.id;

  return (
    <div className="space-y-8">
      <header>
        <h1 className="text-2xl font-semibold text-slate-900">AR / AP</h1>
        <p className="mt-1 text-sm text-slate-500">
          Receipts and payments move money; allocation decides which invoices the money settles.
          Neither touches the other: a cash document posts once, and un-allocating only reopens the
          invoice.
        </p>
      </header>

      <nav className="flex gap-1 border-b border-slate-200">
        {visible.map((tab) => (
          <button
            key={tab.id}
            type="button"
            onClick={() => setActive(tab.id)}
            className={`-mb-px border-b-2 px-4 py-2 text-sm font-medium transition ${
              current === tab.id
                ? 'border-brand-600 text-brand-700'
                : 'border-transparent text-slate-500 hover:text-slate-700'
            }`}
          >
            {tab.label}
          </button>
        ))}
      </nav>

      {current === 'open-items' ? <OpenItemsTab /> : null}
      {current === 'aging' ? <AgingTab /> : null}
      {current === 'receipts' ? <CashDocumentsTab direction="receipt" /> : null}
      {current === 'payments' ? <CashDocumentsTab direction="payment" /> : null}
    </div>
  );
}

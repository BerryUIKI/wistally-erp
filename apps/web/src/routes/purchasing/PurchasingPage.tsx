import { useState } from 'react';

import { useAuth } from '../../lib/auth';
import { GoodsReceiptsTab } from './GoodsReceiptsTab';
import { PurchaseInvoicesTab } from './PurchaseInvoicesTab';
import { PurchaseOrdersTab } from './PurchaseOrdersTab';
import { PurchaseReturnsTab } from './PurchaseReturnsTab';

const TABS = [
  { id: 'orders', label: 'Purchase orders', permission: 'purchasing.order.view' },
  { id: 'receipts', label: 'Goods receipts', permission: 'purchasing.receipt.view' },
  { id: 'invoices', label: 'Invoices', permission: 'purchasing.invoice.view' },
  { id: 'returns', label: 'Returns', permission: 'purchasing.return.view' },
] as const;

type TabId = (typeof TABS)[number]['id'];

export function PurchasingPage() {
  const { can } = useAuth();
  const [active, setActive] = useState<TabId>('orders');

  const visible = TABS.filter((tab) => can(tab.permission));
  const current = visible.some((tab) => tab.id === active) ? active : visible[0]?.id;

  return (
    <div className="space-y-8">
      <header>
        <h1 className="text-2xl font-semibold text-slate-900">Purchasing</h1>
        <p className="mt-1 text-sm text-slate-500">
          Ordered goods arrive against an approved purchase order. Posting a receipt brings stock in
          and books the accrual in the same transaction.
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

      {current === 'orders' ? <PurchaseOrdersTab /> : null}
      {current === 'receipts' ? <GoodsReceiptsTab /> : null}
      {current === 'invoices' ? <PurchaseInvoicesTab /> : null}
      {current === 'returns' ? <PurchaseReturnsTab /> : null}
    </div>
  );
}

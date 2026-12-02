import { useState } from 'react';

import { useAuth } from '../../lib/auth';
import { DeliveriesTab } from './DeliveriesTab';
import { SalesInvoicesTab } from './SalesInvoicesTab';
import { SalesOrdersTab } from './SalesOrdersTab';
import { SalesReturnsTab } from './SalesReturnsTab';

const TABS = [
  { id: 'orders', label: 'Sales orders', permission: 'sales.order.view' },
  { id: 'deliveries', label: 'Deliveries', permission: 'sales.delivery.view' },
  { id: 'invoices', label: 'Invoices', permission: 'sales.invoice.view' },
  { id: 'returns', label: 'Returns', permission: 'sales.return.view' },
] as const;

type TabId = (typeof TABS)[number]['id'];

export function SalesPage() {
  const { can } = useAuth();
  const [active, setActive] = useState<TabId>('orders');

  const visible = TABS.filter((tab) => can(tab.permission));
  const current = visible.some((tab) => tab.id === active) ? active : visible[0]?.id;

  return (
    <div className="space-y-8">
      <header>
        <h1 className="text-2xl font-semibold text-slate-900">Sales</h1>
        <p className="mt-1 text-sm text-slate-500">
          Goods go out against an approved sales order. Posting a delivery issues stock at the
          moving average and books the cost of sales in the same transaction.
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

      {current === 'orders' ? <SalesOrdersTab /> : null}
      {current === 'deliveries' ? <DeliveriesTab /> : null}
      {current === 'invoices' ? <SalesInvoicesTab /> : null}
      {current === 'returns' ? <SalesReturnsTab /> : null}
    </div>
  );
}

import { SystemHealthCard } from '../components/SystemHealthCard';
import { useAuth } from '../lib/auth';

function Stat({ label, value }: { label: string; value: string }) {
  return (
    <div className="rounded-xl border border-slate-200 bg-white p-5">
      <p className="text-xs font-medium uppercase tracking-wide text-slate-500">{label}</p>
      <p className="mt-2 text-2xl font-semibold text-slate-900">{value}</p>
    </div>
  );
}

export function DashboardPage() {
  const { user } = useAuth();
  if (!user) {
    return null;
  }

  return (
    <div className="space-y-8">
      <header>
        <h1 className="text-2xl font-semibold text-slate-900">Welcome back, {user.displayName}</h1>
        <p className="mt-1 text-sm text-slate-500">
          Purchasing, sales, AR/AP and the daily integrity checks are live.
        </p>
      </header>

      <section className="grid gap-4 sm:grid-cols-3">
        <Stat label="Company" value={user.companyName} />
        <Stat label="Roles" value={user.roles.join(', ') || '—'} />
        <Stat label="Permissions" value={String(user.permissions.length)} />
      </section>

      <SystemHealthCard />

      <section className="rounded-xl border border-slate-200 bg-white p-6">
        <h2 className="text-sm font-semibold text-slate-900">What exists so far</h2>
        <ul className="mt-3 space-y-2 text-sm text-slate-600">
          <li>• Purchase and sales documents post to the ledger and reverse without edits</li>
          <li>• Receipts, payments, allocation and aging settle receivables and payables</li>
          <li>• Nightly integrity checks compare the subledgers, stock and accounts</li>
          <li>• Session authentication, role permissions and an append-only audit log</li>
        </ul>
      </section>
    </div>
  );
}

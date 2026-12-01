const STYLES: Readonly<Record<string, string>> = {
  draft: 'bg-slate-100 text-slate-700',
  submitted: 'bg-amber-50 text-amber-700',
  approved: 'bg-sky-50 text-sky-700',
  posted: 'bg-emerald-50 text-emerald-700',
  cancelled: 'bg-slate-100 text-slate-500 line-through',
  reversed: 'bg-rose-50 text-rose-700',
};

/** One badge for the shared document state machine of `docs/03 §2`. */
export function DocumentStatusBadge({ status }: { readonly status: string }) {
  return (
    <span
      className={`rounded-full px-2 py-0.5 text-xs font-medium ${
        STYLES[status] ?? 'bg-slate-100 text-slate-700'
      }`}
    >
      {status}
    </span>
  );
}

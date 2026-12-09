"use client";

export function DocStatusBadge({
  docstatus,
  workflowState,
}: {
  docstatus?: number | null;
  workflowState?: string | null;
}) {
  const ds = docstatus ?? 0;
  const label =
    workflowState && workflowState.trim()
      ? workflowState
      : ds === 1
        ? "Submitted"
        : ds === 2
          ? "Cancelled"
          : "Draft";
  const cls =
    ds === 1
      ? "bg-[var(--success-bg)] text-[var(--success)]"
      : ds === 2
        ? "bg-[var(--danger-bg)] text-[var(--danger)]"
        : "bg-[var(--surface-2)] text-[var(--text-secondary)]";
  return (
    <span className={`inline-flex rounded-full px-2.5 py-0.5 text-xs font-medium ${cls}`}>{label}</span>
  );
}

export function PaymentStatusBadge({ status }: { status?: string | null }) {
  if (!status) return null;
  const s = status.toLowerCase();
  let cls = "bg-[var(--surface-2)] text-[var(--text-secondary)]";
  if (s.includes("paid")) cls = "bg-[var(--success-bg)] text-[var(--success)]";
  else if (s.includes("unpaid")) cls = "bg-[var(--warning-bg)] text-[var(--warning)]";
  else if (s.includes("overdue")) cls = "bg-[var(--danger-bg)] text-[var(--danger)]";
  return (
    <span className={`inline-flex rounded-full px-2.5 py-0.5 text-xs font-medium ${cls}`}>{status}</span>
  );
}

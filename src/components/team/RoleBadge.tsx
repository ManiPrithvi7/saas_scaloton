const ROLE_STYLES: Record<string, string> = {
  Admin: "bg-red-100 text-red-800",
  Manager: "bg-yellow-100 text-yellow-800",
  User: "bg-green-100 text-green-800",
};

export function RoleBadge({ role }: { role: string }) {
  const style = ROLE_STYLES[role] ?? "bg-[var(--surface-2)] text-[var(--text-secondary)]";
  return (
    <span className={`inline-flex items-center rounded px-2 py-0.5 text-[11px] font-semibold ${style}`}>
      {role}
    </span>
  );
}

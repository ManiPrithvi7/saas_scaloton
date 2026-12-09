const MATRIX = [
  { action: "Invite members", admin: true, manager: true, user: false },
  { action: "Edit member roles", admin: true, manager: "User only", user: false },
  { action: "Reset passwords", admin: true, manager: true, user: false },
  { action: "Module settings", admin: true, manager: false, user: false },
  { action: "Custom modules (ERPNext admin)", admin: "System Manager", manager: false, user: false },
  { action: "View assigned modules", admin: "All", manager: "Configured", user: "Configured" },
];

function cell(value: boolean | string) {
  if (value === true) return "Yes";
  if (value === false) return "—";
  return value;
}

export default function SettingsTeamRolesPage() {
  return (
    <div className="fo-card p-6 overflow-x-auto">
      <h3 className="text-base font-medium mb-4">Role permissions</h3>
      <table className="w-full text-sm">
        <thead className="text-left text-[var(--text-secondary)]">
          <tr>
            <th className="pb-2 font-medium">Action</th>
            <th className="pb-2 font-medium">Admin</th>
            <th className="pb-2 font-medium">Manager</th>
            <th className="pb-2 font-medium">User</th>
          </tr>
        </thead>
        <tbody>
          {MATRIX.map((row) => (
            <tr key={row.action} className="border-t border-[var(--border)]">
              <td className="py-2">{row.action}</td>
              <td className="py-2">{cell(row.admin)}</td>
              <td className="py-2">{cell(row.manager)}</td>
              <td className="py-2">{cell(row.user)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { RoleBadge } from "@/components/team/RoleBadge";
import { ModuleAccessEditor } from "@/components/team/ModuleAccessEditor";
import { TEAM_ROLES } from "@/lib/team/roles";
import { parseModuleAccess } from "@/lib/team/module-access";

type ModuleOption = { slug: string; label: string };

type MemberDetailProps = {
  member: {
    id: string;
    userId: string;
    email: string;
    name: string;
    role: string;
    status: string;
    moduleAccess: unknown;
  };
  modules: ModuleOption[];
};

export function MemberDetail({ member, modules }: MemberDetailProps) {
  const router = useRouter();
  const [role, setRole] = useState(member.role);
  const [status, setStatus] = useState(member.status);
  const [moduleAccess, setModuleAccess] = useState<string[] | null>(
    parseModuleAccess(member.moduleAccess)
  );
  const [error, setError] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  const save = async () => {
    setSaving(true);
    setError(null);
    setMessage(null);
    const res = await fetch(`/api/team/members/${member.id}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      credentials: "same-origin",
      body: JSON.stringify({ role, status, moduleAccess }),
    });
    const data = await res.json().catch(() => ({}));
    setSaving(false);
    if (!res.ok) {
      setError(data.error ?? "Update failed");
      return;
    }
    setMessage("Saved");
    router.refresh();
  };

  const resetPassword = async () => {
    setSaving(true);
    setError(null);
    setMessage(null);
    const res = await fetch(`/api/team/members/${member.id}/reset-password`, {
      method: "POST",
      credentials: "same-origin",
    });
    const data = await res.json().catch(() => ({}));
    setSaving(false);
    if (!res.ok) {
      setError(data.error ?? "Reset failed");
      return;
    }
    setMessage("New password sent (check server console in dev)");
  };

  const deactivate = async () => {
    if (!confirm("Deactivate this member?")) return;
    const res = await fetch(`/api/team/members/${member.id}`, { method: "DELETE", credentials: "same-origin" });
    if (!res.ok) {
      const data = await res.json().catch(() => ({}));
      setError(data.error ?? "Deactivate failed");
      return;
    }
    router.push("/dashboard/settings/team");
    router.refresh();
  };

  return (
    <div className="fo-card p-6 space-y-6 max-w-lg">
      <div>
        <h2 className="text-lg font-semibold">{member.name}</h2>
        <p className="text-sm text-[var(--text-secondary)]">{member.email}</p>
        <p className="text-xs font-mono mt-1">Login ID: {member.userId}</p>
        <div className="mt-2"><RoleBadge role={member.role} /></div>
      </div>

      <div>
        <label className="block text-sm mb-1">Role</label>
        <select className="fo-input" value={role} onChange={(e) => setRole(e.target.value)}>
          {TEAM_ROLES.map((r) => (
            <option key={r} value={r}>{r}</option>
          ))}
        </select>
      </div>

      <div>
        <label className="block text-sm mb-1">Status</label>
        <select className="fo-input" value={status} onChange={(e) => setStatus(e.target.value)}>
          <option value="pending">Pending</option>
          <option value="active">Active</option>
          <option value="inactive">Inactive</option>
        </select>
      </div>

      <div>
        <label className="block text-sm mb-2">Module access</label>
        <ModuleAccessEditor modules={modules} selected={moduleAccess} onChange={setModuleAccess} />
      </div>

      {error && <p className="text-sm text-[var(--danger)]">{error}</p>}
      {message && <p className="text-sm text-green-700">{message}</p>}

      <div className="flex flex-wrap gap-2">
        <button type="button" onClick={save} disabled={saving} className="fo-btn fo-btn-primary text-sm">
          Save changes
        </button>
        <button type="button" onClick={resetPassword} disabled={saving} className="fo-btn fo-btn-secondary text-sm">
          Reset password
        </button>
        <button type="button" onClick={deactivate} disabled={saving} className="fo-btn fo-btn-secondary text-sm text-[var(--danger)]">
          Deactivate
        </button>
      </div>
    </div>
  );
}

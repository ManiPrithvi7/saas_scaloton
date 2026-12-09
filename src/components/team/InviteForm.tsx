"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { ModuleAccessEditor } from "@/components/team/ModuleAccessEditor";
import { LoadingButton } from "@/components/ui/LoadingButton";
import { TEAM_ROLES } from "@/lib/team/roles";

type ModuleOption = { slug: string; label: string };

export function InviteForm({ modules }: { modules: ModuleOption[] }) {
  const router = useRouter();
  const [email, setEmail] = useState("");
  const [name, setName] = useState("");
  const [role, setRole] = useState("member");
  const [moduleAccess, setModuleAccess] = useState<string[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    setError(null);
    const res = await fetch("/api/team/members", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      credentials: "same-origin",
      body: JSON.stringify({ email, name, role, moduleAccess }),
    });
    const data = await res.json().catch(() => ({}));
    setSaving(false);
    if (!res.ok) {
      setError(data.error ?? "Invite failed");
      return;
    }
    router.push("/dashboard/settings/team");
    router.refresh();
  };

  return (
    <form onSubmit={submit} className="fo-card p-6 space-y-4 max-w-lg">
      <div>
        <label className="block text-sm mb-1">Email</label>
        <input className="fo-input" type="email" required value={email} onChange={(e) => setEmail(e.target.value)} />
      </div>
      <div>
        <label className="block text-sm mb-1">Name</label>
        <input className="fo-input" required value={name} onChange={(e) => setName(e.target.value)} />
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
        <label className="block text-sm mb-2">Module access</label>
        <ModuleAccessEditor modules={modules} selected={moduleAccess} onChange={setModuleAccess} />
      </div>
      {error && <p className="text-sm text-[var(--danger)]">{error}</p>}
      <p className="text-xs text-[var(--text-tertiary)]">
        Credentials are logged to the server console in development.
      </p>
      <LoadingButton
        type="submit"
        loading={saving}
        loadingLabel="Inviting…"
        className="fo-btn fo-btn-primary text-sm"
      >
        Send invite
      </LoadingButton>
    </form>
  );
}

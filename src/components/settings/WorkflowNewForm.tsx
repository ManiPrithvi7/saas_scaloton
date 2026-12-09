"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import type { LinkTargetOption } from "@/lib/modules/link-targets";

function groupByTarget(targets: LinkTargetOption[]): Map<string, LinkTargetOption[]> {
  const groups = new Map<string, LinkTargetOption[]>();
  for (const target of targets) {
    const list = groups.get(target.group) ?? [];
    list.push(target);
    groups.set(target.group, list);
  }
  return groups;
}

export function WorkflowNewForm({ driverOptions }: { driverOptions: LinkTargetOption[] }) {
  const router = useRouter();
  const [name, setName] = useState("");
  const [driverDoctype, setDriverDoctype] = useState("");
  const [description, setDescription] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const groups = groupByTarget(driverOptions);

  const submit = async () => {
    setBusy(true);
    setError(null);
    const res = await fetch("/api/workflows", {
      method: "POST",
      credentials: "same-origin",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ name, driverDoctype, description }),
    });
    const data = await res.json().catch(() => ({}));
    setBusy(false);
    if (!res.ok) {
      setError(data.error ?? "Could not create the workflow");
      return;
    }
    router.push(`/dashboard/settings/workflows/${encodeURIComponent(data.slug)}`);
  };

  return (
    <div className="space-y-4">
      <div>
        <label htmlFor="wf-name" className="mb-1 block text-sm font-medium">
          What is this flow called?
        </label>
        <input
          id="wf-name"
          className="fo-input w-full max-w-md"
          value={name}
          placeholder="Warranty claims"
          onChange={(e) => setName(e.target.value)}
        />
      </div>

      <div>
        <label htmlFor="wf-driver" className="mb-1 block text-sm font-medium">
          Which records does it move?
        </label>
        <select
          id="wf-driver"
          className="fo-input w-full max-w-md"
          value={driverDoctype}
          onChange={(e) => setDriverDoctype(e.target.value)}
        >
          <option value="">Select an entity…</option>
          {[...groups.entries()].map(([group, items]) => (
            <optgroup key={group} label={group}>
              {items.map((item) => (
                <option key={item.value} value={item.value}>
                  {item.label}
                </option>
              ))}
            </optgroup>
          ))}
        </select>
      </div>

      <div>
        <label htmlFor="wf-description" className="mb-1 block text-sm font-medium">
          Note for your team
        </label>
        <textarea
          id="wf-description"
          className="fo-input w-full max-w-md"
          rows={2}
          value={description}
          onChange={(e) => setDescription(e.target.value)}
        />
      </div>

      {error ? <p className="text-sm text-[var(--danger)]">{error}</p> : null}

      <div className="flex items-center gap-2">
        <button type="button" className="fo-btn fo-btn-primary" disabled={busy || !name.trim() || !driverDoctype} onClick={submit}>
          {busy ? "Creating…" : "Create workflow"}
        </button>
        <button type="button" className="fo-btn fo-btn-secondary" onClick={() => router.back()}>
          Cancel
        </button>
      </div>
    </div>
  );
}

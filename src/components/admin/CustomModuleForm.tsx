"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { LoadingButton } from "@/components/ui/LoadingButton";

type CustomModuleFormProps = {
  mode: "create" | "edit";
  moduleId?: string;
  initial?: {
    name: string;
    slug: string;
    description?: string | null;
    icon?: string | null;
    color?: string | null;
    order?: number;
  };
};

export function CustomModuleForm({ mode, moduleId, initial }: CustomModuleFormProps) {
  const router = useRouter();
  const [name, setName] = useState(initial?.name ?? "");
  const [slug, setSlug] = useState(initial?.slug ?? "");
  const [description, setDescription] = useState(initial?.description ?? "");
  const [icon, setIcon] = useState(initial?.icon ?? "");
  const [color, setColor] = useState(initial?.color ?? "");
  const [order, setOrder] = useState(initial?.order ?? 0);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  const save = async () => {
    setSaving(true);
    setError(null);
    const payload = { name, slug, description, icon, color, order };
    const url =
      mode === "create" ? "/api/modules/custom" : `/api/modules/custom/${moduleId}`;
    const method = mode === "create" ? "POST" : "PATCH";

    const res = await fetch(url, {
      method,
      headers: { "Content-Type": "application/json" },
      credentials: "same-origin",
      body: JSON.stringify(payload),
    });

    const data = await res.json().catch(() => ({}));
    setSaving(false);

    if (!res.ok) {
      setError(data.error ?? "Save failed");
      return;
    }

    router.push(`/dashboard/settings/modules/${encodeURIComponent(data.slug ?? slug)}`);
    router.refresh();
  };

  return (
    <div className="space-y-4 max-w-xl">
      {error && (
        <p className="text-sm text-red-700 bg-red-50 border border-red-200 rounded-[var(--radius-sm)] px-3 py-2">
          {error}
        </p>
      )}
      <label className="block space-y-1">
        <span className="text-sm font-medium">Module name</span>
        <input className="fo-input w-full" value={name} onChange={(e) => setName(e.target.value)} />
      </label>
      <label className="block space-y-1">
        <span className="text-sm font-medium">Slug</span>
        <input className="fo-input w-full font-mono text-sm" value={slug} onChange={(e) => setSlug(e.target.value)} />
      </label>
      <label className="block space-y-1">
        <span className="text-sm font-medium">Description</span>
        <textarea className="fo-input w-full min-h-[80px]" value={description} onChange={(e) => setDescription(e.target.value)} />
      </label>
      <div className="grid grid-cols-2 gap-4">
        <label className="block space-y-1">
          <span className="text-sm font-medium">Icon (Lucide name)</span>
          <input className="fo-input w-full" placeholder="Box" value={icon} onChange={(e) => setIcon(e.target.value)} />
        </label>
        <label className="block space-y-1">
          <span className="text-sm font-medium">Color</span>
          <input className="fo-input w-full" placeholder="#3b82f6" value={color} onChange={(e) => setColor(e.target.value)} />
        </label>
      </div>
      <label className="block space-y-1">
        <span className="text-sm font-medium">Order</span>
        <input
          type="number"
          className="fo-input w-32"
          value={order}
          onChange={(e) => setOrder(Number(e.target.value))}
        />
      </label>
      <LoadingButton
        type="button"
        className="fo-btn fo-btn-primary"
        loading={saving}
        loadingLabel="Saving…"
        onClick={save}
      >
        {mode === "create" ? "Create module" : "Save changes"}
      </LoadingButton>
    </div>
  );
}

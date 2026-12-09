"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { FieldBuilder } from "@/components/admin/FieldBuilder";
import { Switch } from "@/components/ui/Switch";
import { LoadingButton } from "@/components/ui/LoadingButton";
import type { FieldImpact, FieldSchema } from "@/types/custom-module";
import { parseFieldSchema } from "@/types/custom-module";
import type { LinkTargetOption } from "@/lib/modules/link-targets";

type CustomDocTypeFormProps = {
  moduleId: string;
  /** Slug of the module this entity belongs to - where the form returns after saving. */
  moduleSlug: string;
  mode: "create" | "edit";
  doctypeId?: string;
  linkTargets?: LinkTargetOption[];
  initial?: {
    name: string;
    slug: string;
    description?: string | null;
    isSubmittable?: boolean;
    fieldSchema?: unknown;
  };
};

export function CustomDocTypeForm({
  moduleId,
  moduleSlug,
  mode,
  doctypeId,
  linkTargets = [],
  initial,
}: CustomDocTypeFormProps) {
  const router = useRouter();
  const [name, setName] = useState(initial?.name ?? "");
  const [slug, setSlug] = useState(initial?.slug ?? "");
  const [description, setDescription] = useState(initial?.description ?? "");
  const [isSubmittable, setIsSubmittable] = useState(initial?.isSubmittable ?? false);
  const [fieldSchema, setFieldSchema] = useState<FieldSchema>(
    parseFieldSchema(initial?.fieldSchema)
  );
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [impact, setImpact] = useState<FieldImpact>({});

  useEffect(() => {
    if (mode !== "edit" || !doctypeId) return;
    let cancelled = false;
    fetch(`/api/modules/custom/${moduleId}/doctypes/${doctypeId}/impact`, {
      credentials: "same-origin",
    })
      .then(async (res) => (res.ok ? ((await res.json()) as FieldImpact) : {}))
      .then((data) => {
        if (!cancelled && data && typeof data === "object") setImpact(data);
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [mode, moduleId, doctypeId]);

  const save = async () => {
    setSaving(true);
    setError(null);
    const payload = { name, slug, description, isSubmittable, fieldSchema };
    const url =
      mode === "create"
        ? `/api/modules/custom/${moduleId}/doctypes`
        : `/api/modules/custom/${moduleId}/doctypes/${doctypeId}`;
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

    router.push(
      `/dashboard/settings/modules/${encodeURIComponent(moduleSlug)}/entities/${encodeURIComponent(
        data.slug ?? slug
      )}`
    );
    router.refresh();
  };

  return (
    <div className="space-y-6 max-w-4xl">
      {error && (
        <p className="text-sm text-red-700 bg-red-50 border border-red-200 rounded-[var(--radius-sm)] px-3 py-2">
          {error}
        </p>
      )}

      <div className="grid gap-4 max-w-xl">
        <label className="block space-y-1">
          <span className="text-sm font-medium">Entity name</span>
          <input className="fo-input w-full" value={name} onChange={(e) => setName(e.target.value)} />
        </label>
        <label className="block space-y-1">
          <span className="text-sm font-medium">Slug</span>
          <input className="fo-input w-full font-mono text-sm" value={slug} onChange={(e) => setSlug(e.target.value)} />
        </label>
        <label className="block space-y-1">
          <span className="text-sm font-medium">Description</span>
          <textarea className="fo-input w-full min-h-[60px]" value={description} onChange={(e) => setDescription(e.target.value)} />
        </label>
        <Switch
          checked={isSubmittable}
          onChange={setIsSubmittable}
          label="Submittable"
          hint="Records go through draft, submitted and cancelled states, and can be linked by other documents."
        />
      </div>

      {mode === "edit" && Object.keys(impact).length > 0 ? (
        <p className="text-sm text-[var(--text-secondary)] bg-[var(--surface-2)] border border-[var(--border)] rounded-[var(--radius-sm)] px-3 py-2">
          This DocType is live in ERPNext. Saving only changes the definition here — press
          <strong> Publish</strong> on the module to apply it. Renames copy their values into a new column, removals
          leave the stored column in place, and re-adding a name brings its values back.
        </p>
      ) : null}

      <FieldBuilder
        initialFields={fieldSchema}
        onChange={setFieldSchema}
        linkTargets={linkTargets}
        impact={impact}
      />

      <LoadingButton
        type="button"
        className="fo-btn fo-btn-primary"
        loading={saving}
        loadingLabel="Saving…"
        onClick={save}
      >
        {mode === "create" ? "Create entity" : "Save entity"}
      </LoadingButton>
    </div>
  );
}

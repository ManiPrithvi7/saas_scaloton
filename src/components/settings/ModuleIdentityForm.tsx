"use client";

import { useState } from "react";
import { LoadingButton } from "@/components/ui/LoadingButton";
import { Switch } from "@/components/ui/Switch";

type IdentityValues = {
  label: string;
  subtitle: string | null;
  icon: string | null;
  color: string | null;
  order: number;
  isVisible: boolean;
};

type ModuleIdentityFormProps = {
  slug: string;
  initial: IdentityValues;
  hasConfig: boolean;
  onSaved: () => void;
};

/**
 * Edits a module's ModuleConfig row (label, subtitle, icon, colour, order,
 * visibility). App-created modules edit CustomModule instead — see L2 page.
 */
export function ModuleIdentityForm({ slug, initial, hasConfig, onSaved }: ModuleIdentityFormProps) {
  const [label, setLabel] = useState(initial.label);
  const [subtitle, setSubtitle] = useState(initial.subtitle ?? "");
  const [icon, setIcon] = useState(initial.icon ?? "");
  const [color, setColor] = useState(initial.color ?? "");
  const [order, setOrder] = useState(initial.order);
  const [isVisible, setIsVisible] = useState(initial.isVisible);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const save = async () => {
    setSaving(true);
    setError(null);
    const res = await fetch(`/api/settings/modules/${encodeURIComponent(slug)}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      credentials: "same-origin",
      body: JSON.stringify({
        label: label.trim() || null,
        subtitle: subtitle.trim() || null,
        icon: icon.trim() || null,
        color: color.trim() || null,
        order,
        isVisible,
      }),
    });
    setSaving(false);
    if (!res.ok) {
      const body = (await res.json().catch(() => ({}))) as { error?: string };
      setError(body.error ?? "Save failed");
      return;
    }
    onSaved();
  };

  const reset = async () => {
    setSaving(true);
    await fetch(`/api/settings/modules/${encodeURIComponent(slug)}`, {
      method: "DELETE",
      credentials: "same-origin",
    });
    setSaving(false);
    setIsVisible(initial.isVisible);
    onSaved();
  };

  return (
    <div className="space-y-4">
      {error ? <p className="text-sm text-[var(--danger)]">{error}</p> : null}

      <div className="grid gap-4 sm:grid-cols-2">
        <Field label="Display name">
          <input
            className="fo-input"
            value={label}
            onChange={(e) => setLabel(e.target.value)}
            placeholder="Display name"
          />
        </Field>
        <Field label="Short description">
          <input
            className="fo-input"
            value={subtitle}
            onChange={(e) => setSubtitle(e.target.value)}
            placeholder="Shown under the module name"
          />
        </Field>
        <Field label="Icon name" hint="Any Lucide icon, e.g. Users">
          <input
            className="fo-input"
            value={icon}
            onChange={(e) => setIcon(e.target.value)}
            placeholder="Users"
          />
        </Field>
        <Field label="Colour" hint="Hex, e.g. #6366f1">
          <input
            className="fo-input"
            value={color}
            onChange={(e) => setColor(e.target.value)}
            placeholder="#6366f1"
          />
        </Field>
        <Field label="Position" hint="Lower numbers appear first in the sidebar">
          <input
            type="number"
            className="fo-input"
            value={order}
            onChange={(e) => setOrder(parseInt(e.target.value, 10) || 0)}
          />
        </Field>
      </div>

      <div className="border-t border-[var(--border)] pt-3">
        <Switch
          checked={isVisible}
          onChange={setIsVisible}
          label="Show this module to the team"
          hint="Turning it off removes the module from the sidebar. Nothing is deleted and access is unchanged."
        />
      </div>

      <div className="flex items-center gap-2 border-t border-[var(--border)] pt-3">
        <LoadingButton
          type="button"
          onClick={save}
          loading={saving}
          loadingLabel="Saving…"
          className="fo-btn fo-btn-primary text-sm"
        >
          Save
        </LoadingButton>
        {hasConfig ? (
          <button
            type="button"
            onClick={reset}
            disabled={saving}
            className="fo-btn text-sm disabled:opacity-50"
          >
            Reset to defaults
          </button>
        ) : null}
      </div>
    </div>
  );
}

function Field({
  label,
  hint,
  children,
}: {
  label: string;
  hint?: string;
  children: React.ReactNode;
}) {
  return (
    <label className="block">
      <span className="mb-1 block text-[11px] font-medium uppercase tracking-wide text-[var(--text-tertiary)]">
        {label}
      </span>
      {children}
      {hint ? <span className="mt-1 block text-[11px] text-[var(--text-tertiary)]">{hint}</span> : null}
    </label>
  );
}

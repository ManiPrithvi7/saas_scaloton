"use client";

import { useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { ModuleIcon } from "@/components/admin/ModuleIcon";
import { PageHeader } from "@/components/ui/PageHeader";
import type { SettingsModule } from "@/lib/settings/settings-tree";
import { UX_TERMS, entityCount } from "@/lib/ux/terms";

function VisibilityToggle({ module }: { module: SettingsModule }) {
  const router = useRouter();
  const [saving, setSaving] = useState(false);
  const enabled = module.isVisible;

  const toggle = async () => {
    setSaving(true);
    await fetch(`/api/settings/modules/${encodeURIComponent(module.slug)}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      credentials: "same-origin",
      body: JSON.stringify({ isVisible: !enabled, order: module.order }),
    });
    setSaving(false);
    router.refresh();
  };

  return (
    <button
      type="button"
      role="switch"
      aria-checked={enabled}
      disabled={saving}
      onClick={toggle}
      aria-label={`${enabled ? "Disable" : "Enable"} ${module.label} module`}
      className={`shrink-0 rounded-full border px-2.5 py-1 text-[11px] font-medium transition-colors disabled:opacity-50 ${
        enabled
          ? "border-[var(--accent)] bg-[var(--accent)]/10 text-[var(--accent)]"
          : "border-[var(--border)] bg-[var(--surface-2)] text-[var(--text-tertiary)]"
      }`}
    >
      {saving ? "Saving…" : enabled ? "Enabled" : "Disabled"}
    </button>
  );
}

function ModuleCard({ module }: { module: SettingsModule }) {
  const href = `/dashboard/settings/modules/${encodeURIComponent(module.slug)}`;

  return (
    <div className="fo-card flex flex-col p-4">
      <div className="flex items-start justify-between gap-3">
        <div className="flex min-w-0 items-center gap-2.5">
          <span
            className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-[var(--radius-sm)]"
            style={{ backgroundColor: module.color || "var(--accent)", color: "#fff" }}
          >
            <ModuleIcon name={module.icon} className="h-4 w-4" />
          </span>
          <div className="min-w-0">
            <Link
              href={href}
              className="block truncate text-sm font-medium text-[var(--text-primary)] hover:text-[var(--accent)] hover:underline"
            >
              {module.label}
            </Link>
            <p className="truncate text-[11px] text-[var(--text-tertiary)]">
              {entityCount(module.entityCount)}
              {module.isCustom ? ` · ${UX_TERMS.custom}` : module.isCore ? "" : " · From your ERP"}
            </p>
          </div>
        </div>
        <VisibilityToggle module={module} />
      </div>

      {module.subtitle ? (
        <p className="mt-3 line-clamp-2 text-xs text-[var(--text-secondary)]">{module.subtitle}</p>
      ) : null}

      <div className="mt-auto pt-3">
        <Link href={href} className="fo-btn fo-btn-secondary text-xs">
          Manage entities
        </Link>
      </div>
    </div>
  );
}

export function ModuleSettings({ modules }: { modules: SettingsModule[] }) {
  return (
    <div className="space-y-6">
      <PageHeader
        title="Modules"
        description="Each module holds the forms your team works with. Turn a module off to hide it from the sidebar, or open one to manage its forms."
        actions={
          <Link href="/dashboard/settings/modules/new" className="fo-btn fo-btn-primary text-sm">
            + Create Module
          </Link>
        }
      />

      {modules.length === 0 ? (
        <div className="fo-card p-10 text-center text-sm text-[var(--text-tertiary)]">
          No modules available to configure.
        </div>
      ) : (
        <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
          {modules.map((module) => (
            <ModuleCard key={module.slug} module={module} />
          ))}
        </div>
      )}
    </div>
  );
}

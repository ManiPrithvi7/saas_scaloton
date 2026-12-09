"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { CustomModuleForm } from "@/components/admin/CustomModuleForm";
import { PublishModuleButton } from "@/components/admin/PublishModuleButton";
import { ModuleIdentityForm } from "@/components/settings/ModuleIdentityForm";
import { PageHeader } from "@/components/ui/PageHeader";
import { SectionCard } from "@/components/ui/SectionCard";
import type { SettingsEntity } from "@/lib/settings/settings-tree";
import { UX_TERMS, entityCount } from "@/lib/ux/terms";

export type ModuleDetailProps = {
  module: {
    slug: string;
    label: string;
    subtitle: string | null;
    icon: string | null;
    color: string | null;
    order: number;
    isVisible: boolean;
    isCustom: boolean;
  };
  entities: SettingsEntity[];
  hasConfig: boolean;
  customModule: {
    id: string;
    name: string;
    slug: string;
    description: string | null;
    icon: string | null;
    color: string | null;
    order: number;
  } | null;
};

function EntityRow({
  entity,
  moduleSlug,
}: {
  entity: SettingsEntity;
  moduleSlug: string;
}) {
  const base = `/dashboard/settings/modules/${encodeURIComponent(moduleSlug)}/entities/${encodeURIComponent(entity.slug)}`;
  const badge = entity.isDraft
    ? UX_TERMS.draft
    : entity.kind === "custom"
      ? UX_TERMS.custom
      : UX_TERMS.core;

  return (
    <li className="flex items-center justify-between gap-4 px-4 py-3">
      <div className="min-w-0">
        <div className="truncate text-sm font-medium text-[var(--text-primary)]">
          {entity.label}
        </div>
        <div className="text-[11px] text-[var(--text-tertiary)]">
          {badge}
          {entity.doctypeName ? null : " · not published yet"}
          {entity.needsRepublish ? (
            <span className="text-[var(--accent)]"> · field changes not published</span>
          ) : null}
        </div>
      </div>
      <div className="flex shrink-0 items-center gap-3 text-sm">
        {entity.doctypeName ? (
          <Link href={base} className="fo-btn fo-btn-secondary text-xs">
            {UX_TERMS.configure}
          </Link>
        ) : null}
        {entity.kind === "custom" ? (
          <Link href={`${base}/fields`} className="text-xs text-[var(--accent)] hover:underline">
            {entity.doctypeName ? "Edit fields" : "Build fields"}
          </Link>
        ) : null}
      </div>
    </li>
  );
}

export function ModuleDetail({
  module,
  entities,
  hasConfig,
  customModule,
}: ModuleDetailProps) {
  const router = useRouter();
  const onSaved = () => router.refresh();

  return (
    <div className="space-y-6">
      <PageHeader
        title={module.label}
        description={
          module.subtitle ?? `${entityCount(entities.length)} in this module.`
        }
        breadcrumb={[
          { label: "Settings", href: "/dashboard/settings" },
          { label: "Modules", href: "/dashboard/settings/modules" },
          { label: module.label },
        ]}
      />

      <SectionCard
        title="Module details"
        description={
          customModule
            ? "Renaming here changes the module everywhere, including its web address."
            : "How this module appears to your team."
        }
      >
        {customModule ? (
          <div className="space-y-6">
            <CustomModuleForm
              mode="edit"
              moduleId={customModule.id}
              initial={{
                name: customModule.name,
                slug: customModule.slug,
                description: customModule.description,
                icon: customModule.icon,
                color: customModule.color,
                order: customModule.order,
              }}
            />
            <div className="border-t border-[var(--border)] pt-4">
              <PublishModuleButton moduleId={customModule.id} />
              <p className="mt-2 text-xs text-[var(--text-tertiary)]">
                Publishing sends this module and its entities to ERPNext. Until you do, they only
                exist here.
              </p>
            </div>
          </div>
        ) : (
          <ModuleIdentityForm
            slug={module.slug}
            hasConfig={hasConfig}
            onSaved={onSaved}
            initial={{
              label: module.label,
              subtitle: module.subtitle,
              icon: module.icon,
              color: module.color,
              order: module.order,
              isVisible: module.isVisible,
            }}
          />
        )}
      </SectionCard>

      <SectionCard
        title="Entities"
        description="Everything your team can list, open and create inside this module. Configure one to choose its table columns, form fields and defaults."
        actions={
          customModule ? (
            <Link
              href={`/dashboard/settings/modules/${encodeURIComponent(module.slug)}/entities/new`}
              className="fo-btn fo-btn-primary text-xs"
            >
              + Add entity
            </Link>
          ) : null
        }
        isEmpty={entities.length === 0}
        empty={
          <p className="py-6 text-center text-sm text-[var(--text-tertiary)]">
            This module has no entities yet.
          </p>
        }
      >
        <ul className="divide-y divide-[var(--border)] border border-[var(--border)] rounded-[var(--radius-md)]">
          {entities.map((entity) => (
            <EntityRow key={entity.slug} entity={entity} moduleSlug={module.slug} />
          ))}
        </ul>
      </SectionCard>
    </div>
  );
}

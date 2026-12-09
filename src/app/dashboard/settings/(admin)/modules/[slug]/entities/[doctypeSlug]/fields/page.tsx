import { notFound } from "next/navigation";
import Link from "next/link";
import { getAppSession } from "@/lib/auth";
import { CustomDocTypeForm } from "@/components/admin/CustomDocTypeForm";
import { PageHeader } from "@/components/ui/PageHeader";
import { SectionCard } from "@/components/ui/SectionCard";
import { buildLinkTargetOptions } from "@/lib/modules/link-targets";
import { isFieldSchemaStale } from "@/lib/modules/publish-status";
import { emptyRegistry, getModuleRegistryForPage } from "@/lib/erpnext/module-registry";
import { getOrganizationById } from "@/lib/organizations/org";
import { orgIdFromSession } from "@/lib/settings/org-context";
import { getSettingsModuleDetail } from "@/lib/settings/settings-tree";

type PageProps = { params: Promise<{ slug: string; doctypeSlug: string }> };

export default async function EntityFieldsPage({ params }: PageProps) {
  const { slug, doctypeSlug } = await params;
  const session = await getAppSession();
  if (!session) notFound();

  const detail = await getSettingsModuleDetail(session, slug);
  const customModule = detail?.customModule;
  const entity = customModule?.doctypes.find((d) => d.slug === doctypeSlug);
  if (!detail || !customModule || !entity) notFound();

  const orgId = orgIdFromSession(session) ?? "org_default";
  const org = await getOrganizationById(orgId);
  const registry = (await getModuleRegistryForPage(session)) ?? emptyRegistry();
  const linkTargets = buildLinkTargetOptions({
    orgSlug: org?.slug ?? "org",
    registry,
    localModule: customModule,
    excludeLocalSlug: entity.slug,
    excludeErpnextDoctype: entity.erpnextDoctype,
  });
  const needsRepublish = isFieldSchemaStale(entity);

  return (
    <div className="space-y-6">
      <PageHeader
        title={`Fields — ${entity.name}`}
        description="These fields become the entity once you publish it. Everything else on the form — columns, layout, defaults — is configured after publishing."
        breadcrumb={[
          { label: "Settings", href: "/dashboard/settings" },
          { label: "Modules", href: "/dashboard/settings/modules" },
          { label: detail.label, href: `/dashboard/settings/modules/${encodeURIComponent(slug)}` },
          { label: entity.name },
          { label: "Fields" },
        ]}
      />

      {needsRepublish ? (
        <p className="rounded-[var(--radius-md)] border border-[var(--border)] bg-[var(--surface-2)] px-3 py-2 text-sm text-[var(--text-secondary)]">
          Your ERP still has the field list from the last publish.{" "}
          <Link
            href={`/dashboard/settings/modules/${encodeURIComponent(slug)}`}
            className="text-[var(--accent)] hover:underline"
          >
            Publish the module again
          </Link>{" "}
          to send these changes.
        </p>
      ) : null}

      <SectionCard>
        <CustomDocTypeForm
          moduleId={customModule.id}
          moduleSlug={slug}
          doctypeId={entity.id}
          mode="edit"
          linkTargets={linkTargets}
          initial={{
            name: entity.name,
            slug: entity.slug,
            description: entity.description,
            isSubmittable: entity.isSubmittable,
            fieldSchema: entity.fieldSchema,
          }}
        />
      </SectionCard>
    </div>
  );
}

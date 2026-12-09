import { notFound } from "next/navigation";
import { getAppSession } from "@/lib/auth";
import { CustomDocTypeForm } from "@/components/admin/CustomDocTypeForm";
import { PageHeader } from "@/components/ui/PageHeader";
import { SectionCard } from "@/components/ui/SectionCard";
import { buildLinkTargetOptions } from "@/lib/modules/link-targets";
import { emptyRegistry, getModuleRegistryForPage } from "@/lib/erpnext/module-registry";
import { getOrganizationById } from "@/lib/organizations/org";
import { orgIdFromSession } from "@/lib/settings/org-context";
import { getSettingsModuleDetail } from "@/lib/settings/settings-tree";

type PageProps = { params: Promise<{ slug: string }> };

export default async function NewEntityPage({ params }: PageProps) {
  const { slug } = await params;
  const session = await getAppSession();
  if (!session) notFound();

  const detail = await getSettingsModuleDetail(session, slug);
  const customModule = detail?.customModule;
  if (!detail || !customModule) notFound();

  const orgId = orgIdFromSession(session) ?? "org_default";
  const org = await getOrganizationById(orgId);
  const registry = (await getModuleRegistryForPage(session)) ?? emptyRegistry();
  const linkTargets = buildLinkTargetOptions({
    orgSlug: org?.slug ?? "org",
    registry,
    localModule: customModule,
  });

  return (
    <div className="space-y-6">
      <PageHeader
        title={`New entity in ${detail.label}`}
        description="Define the fields here. The entity becomes usable once the module is published."
        breadcrumb={[
          { label: "Settings", href: "/dashboard/settings" },
          { label: "Modules", href: "/dashboard/settings/modules" },
          { label: detail.label, href: `/dashboard/settings/modules/${encodeURIComponent(slug)}` },
          { label: "New entity" },
        ]}
      />

      <SectionCard>
        <CustomDocTypeForm
          moduleId={customModule.id}
          moduleSlug={slug}
          mode="create"
          linkTargets={linkTargets}
        />
      </SectionCard>
    </div>
  );
}

import { notFound } from "next/navigation";
import { getAppSession } from "@/lib/auth";
import { PageHeader } from "@/components/ui/PageHeader";
import { SectionCard } from "@/components/ui/SectionCard";
import { WorkflowNewForm } from "@/components/settings/WorkflowNewForm";
import { buildLinkTargetOptions } from "@/lib/modules/link-targets";
import { emptyRegistry, getModuleRegistryForPage } from "@/lib/erpnext/module-registry";
import { orgIdFromSessionOrDefault } from "@/lib/modules/api-auth";
import { getOrganizationById } from "@/lib/organizations/org";

export default async function NewWorkflowPage() {
  const session = await getAppSession();
  if (!session) notFound();

  const orgId = orgIdFromSessionOrDefault(session);
  const org = await getOrganizationById(orgId);
  const registry = (await getModuleRegistryForPage(session)) ?? emptyRegistry();
  const driverOptions = buildLinkTargetOptions({
    orgSlug: org?.slug ?? "org",
    registry,
  });

  return (
    <div className="space-y-6">
      <PageHeader
        title="New workflow"
        description="A workflow moves the records of one entity through stages. You add the stages and the buttons on the next screen."
        breadcrumb={[
          { label: "Settings", href: "/dashboard/settings" },
          { label: "Workflows", href: "/dashboard/settings/workflows" },
          { label: "New" },
        ]}
      />
      <SectionCard>
        <WorkflowNewForm driverOptions={driverOptions} />
      </SectionCard>
    </div>
  );
}

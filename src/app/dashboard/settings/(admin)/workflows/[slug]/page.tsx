import { notFound } from "next/navigation";
import { getAppSession } from "@/lib/auth";
import { PageHeader } from "@/components/ui/PageHeader";
import { SectionCard } from "@/components/ui/SectionCard";
import { WorkflowEditor } from "@/components/settings/WorkflowEditor";
import { fetchDoctypeMetaForSession } from "@/lib/erpnext/client";
import { orgIdFromSessionOrDefault } from "@/lib/modules/api-auth";
import { normalizeDoctypeMeta } from "@/types/erpnext-meta";
import { isPostgresStoreEnabled } from "@/lib/users/db";
import { getWorkflowBySlug, TRANSITION_ROLES } from "@/lib/workflow/authoring";
import { CAPABILITIES } from "@/lib/workflow/capabilities";

type PageProps = { params: Promise<{ slug: string }> };

export default async function WorkflowDetailPage({ params }: PageProps) {
  const { slug } = await params;
  const session = await getAppSession();
  if (!session || !isPostgresStoreEnabled()) notFound();

  const workflow = await getWorkflowBySlug(orgIdFromSessionOrDefault(session), slug);
  if (!workflow) notFound();

  // An unpublished or unreadable entity has no meta to offer, so the stage field
  // picker simply comes up empty rather than failing the page.
  let fieldNames: string[] = [];
  try {
    const meta = normalizeDoctypeMeta(await fetchDoctypeMetaForSession(session, workflow.driverDoctype));
    fieldNames = meta.fields.map((f) => f.fieldname).filter(Boolean);
  } catch {
    /* no meta */
  }

  return (
    <div className="space-y-6">
      <PageHeader
        title={workflow.name}
        description={`Moves records of ${workflow.driverDoctype}. Stages are enforced by ERPNext once you publish.`}
        breadcrumb={[
          { label: "Settings", href: "/dashboard/settings" },
          { label: "Workflows", href: "/dashboard/settings/workflows" },
          { label: workflow.name },
        ]}
      />
      <SectionCard>
        <WorkflowEditor
          slug={workflow.slug}
          name={workflow.name}
          description={workflow.description}
          driverDoctype={workflow.driverDoctype}
          isActive={workflow.isActive}
          publishedAt={workflow.publishedAt?.toISOString() ?? null}
          fieldNames={fieldNames}
          capabilities={Object.values(CAPABILITIES).map(({ key, label }) => ({ key, label }))}
          roles={TRANSITION_ROLES}
        />
      </SectionCard>
    </div>
  );
}

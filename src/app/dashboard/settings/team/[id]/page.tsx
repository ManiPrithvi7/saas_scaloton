import { notFound } from "next/navigation";
import { getAppSession } from "@/lib/auth";
import { getAllModuleHubsForTenant } from "@/lib/erpnext/module-hubs";
import { getModuleRegistryForPage } from "@/lib/erpnext/module-registry";
import { getTeamMemberById } from "@/lib/team/members";
import { MemberDetail } from "@/components/team/MemberDetail";
import { orgIdFromSession } from "@/lib/settings/org-context";
import { ErpIdentityNotice } from "@/components/erp/ErpIdentityNotice";

type PageProps = { params: Promise<{ id: string }> };

export default async function SettingsTeamMemberPage({ params }: PageProps) {
  const session = await getAppSession();
  if (!session) return null;
  const { id } = await params;
  const orgId = orgIdFromSession(session) ?? "org_default";
  const member = await getTeamMemberById(id, orgId);
  if (!member) notFound();

  // The member row is Postgres-only, so their role, status and profile stay editable;
  // only the per-module grants, which name ERPNext hubs, need an identity to ask for.
  const registry = await getModuleRegistryForPage(session);
  const hubs = registry ? await getAllModuleHubsForTenant(registry, orgId) : [];
  const modules = hubs.map((h) => ({ slug: h.slug, label: h.label }));

  return (
    <div className="space-y-4">
      {!registry && (
        <ErpIdentityNotice>
          This member&rsquo;s details are shown, but module access cannot be listed or set
          until your own account has ERPNext credentials to read the modules from.
        </ErpIdentityNotice>
      )}
      <MemberDetail member={member} modules={modules} />
    </div>
  );
}

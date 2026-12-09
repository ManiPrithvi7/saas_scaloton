import { getAppSession } from "@/lib/auth";
import { getAllModuleHubsForTenant } from "@/lib/erpnext/module-hubs";
import { getModuleRegistryForPage } from "@/lib/erpnext/module-registry";
import { InviteForm } from "@/components/team/InviteForm";
import { orgIdFromSession } from "@/lib/settings/org-context";
import { ErpIdentityNotice } from "@/components/erp/ErpIdentityNotice";

export default async function SettingsTeamInvitePage() {
  const session = await getAppSession();
  if (!session) return null;
  const orgId = orgIdFromSession(session) ?? "org_default";
  const registry = await getModuleRegistryForPage(session);
  // An empty list is the honest fail-closed answer here, and inviting still works:
  // module access can be granted from the member page once there is a registry to
  // read, and blocking the invite form would leave an unprovisioned owner unable to
  // bring in the person who provisions them.
  const hubs = registry ? await getAllModuleHubsForTenant(registry, orgId) : [];
  const modules = hubs.map((h) => ({ slug: h.slug, label: h.label }));

  return (
    <div className="space-y-4">
      <h3 className="text-base font-medium">Invite team member</h3>
      {!registry && (
        <ErpIdentityNotice>
          No modules can be offered with this invitation because this account has no
          ERPNext credentials to read them from. Module access can be set later, on the
          member&rsquo;s page.
        </ErpIdentityNotice>
      )}
      <InviteForm modules={modules} />
    </div>
  );
}

import { redirect } from "next/navigation";
import { getAppSession } from "@/lib/auth";
import { UnsavedChangesProvider } from "@/components/erp/UnsavedChangesProvider";
import { DashboardSidebar } from "@/components/dashboard/DashboardSidebar";
import { TopbarBreadcrumb } from "@/components/dashboard/TopbarBreadcrumb";
import { getAllModuleHubsForTenant } from "@/lib/erpnext/module-hubs";
import { emptyRegistry, getModuleRegistryForPage } from "@/lib/erpnext/module-registry";
import { getTeamMemberForSession } from "@/lib/team/api-auth";
import { filterHubsByAccess, parseModuleAccess } from "@/lib/team/module-access";
import { orgIdFromSession } from "@/lib/settings/org-context";
import { isOrgAdminOrManager } from "@/lib/team/roles";

export default async function DashboardLayout({
  children,
}: { children: React.ReactNode }) {
  const session = await getAppSession();
  if (!session) redirect("/");

  const orgId = orgIdFromSession(session) ?? "org_default";
  // null means this account has no usable ERPNext identity. Before the registry
  // stopped inventing a seed sidebar for that case, it rendered one; after, it
  // threw and every dashboard URL became a 500. Both halves live here now.
  const registry = await getModuleRegistryForPage(session);
  const allHubs = registry ? await getAllModuleHubsForTenant(registry, orgId) : [];
  const member = await getTeamMemberForSession(session);
  const hubs = registry
    ? filterHubsByAccess(allHubs, parseModuleAccess(member?.moduleAccess))
    : [];

  const orgRole = session.user.orgRole ?? member?.role;
  const showSettingsLink =
    orgRole === "org_admin" || isOrgAdminOrManager(orgRole);

  return (
    <UnsavedChangesProvider>
      <div className="min-h-screen bg-[var(--bg)] text-[var(--text-primary)] flex">
        <DashboardSidebar
          initialRegistry={registry ?? emptyRegistry()}
          hubs={hubs}
          showSettingsLink={showSettingsLink}
          orgRole={orgRole}
          userEmail={String(session.user?.email ?? session.user?.id ?? "U")}
        />

        <div className="flex-1 flex flex-col overflow-hidden">
          <header className="h-[52px] bg-[var(--surface)] border-b border-[var(--border)] flex items-center px-5 gap-3 shrink-0">
            <TopbarBreadcrumb hubs={hubs.map((h) => ({ slug: h.slug, label: h.label }))} />

            <div className="flex items-center gap-2">
              <button type="button" className="h-8 w-8 rounded-[var(--radius-sm)] border border-[var(--border)] bg-[var(--surface)] text-[var(--text-secondary)] hover:bg-[var(--surface-2)] hover:text-[var(--text-primary)]">
                ⌘
              </button>
              <button type="button" className="h-8 w-8 rounded-[var(--radius-sm)] border border-[var(--border)] bg-[var(--surface)] text-[var(--text-secondary)] hover:bg-[var(--surface-2)] hover:text-[var(--text-primary)]">
                🔔
              </button>
            </div>
          </header>
          {!registry && (
            <div
              role="alert"
              className="shrink-0 border-b border-[var(--border)] bg-[var(--warning-bg)] px-5 py-2.5 text-[12.5px] text-[var(--warning)]"
            >
              This account is not connected to ERPNext, so no module is listed. Its API
              credentials have to be issued before any data can be read.
            </div>
          )}
          <main className="flex-1 overflow-y-auto p-6">{children}</main>
        </div>
      </div>
    </UnsavedChangesProvider>
  );
}

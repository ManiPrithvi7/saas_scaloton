import type { Session } from "next-auth";
import { notFound } from "next/navigation";
import { getAllModuleHubsForTenant } from "@/lib/erpnext/module-hubs";
import type { ModuleRegistry } from "@/lib/erpnext/module-registry";
import { orgIdFromSession } from "@/lib/settings/org-context";
import { getTeamMemberByUserId } from "@/lib/team/members";
import { assertModuleAccess, parseModuleAccess } from "@/lib/team/module-access";
import { isPostgresStoreEnabled } from "@/lib/users/db";

export async function assertModuleRouteAccess(
  session: Session,
  registry: ModuleRegistry,
  moduleSlug: string
): Promise<void> {
  const orgId = orgIdFromSession(session) ?? "org_default";
  const hubs = await getAllModuleHubsForTenant(registry, orgId);
  const hub = hubs.find((h) => h.slug === moduleSlug);
  if (!hub) notFound();

  if (isPostgresStoreEnabled() && session.user?.id) {
    const member = await getTeamMemberByUserId(session.user.id, orgId);
    try {
      assertModuleAccess(parseModuleAccess(member?.moduleAccess), moduleSlug);
    } catch {
      notFound();
    }
  }
}

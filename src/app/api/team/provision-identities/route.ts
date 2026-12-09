import type { NextRequest } from "next/server";
import { NextResponse } from "next/server";
import { invalidateSnapshotForUser } from "@/lib/auth/session-snapshot";
import { normalizeOrgRole } from "@/lib/team/roles";
import { invalidateCache } from "@/lib/erpnext/cache";
import { isPostgresStoreEnabled, prisma } from "@/lib/users/db";
import { orgIdFromSessionOrDefault, requireSession } from "@/lib/modules/api-auth";
import { getTeamMemberForSession, requireTeamAdmin } from "@/lib/team/api-auth";
import { ensureErpnextIdentityForMember } from "@/lib/team/erpnext-sync";

/**
 * POST /api/team/provision-identities
 *
 * Grants an ERPNext identity to every member of the caller's organization. Gated on
 * the membership role rather than isSystemManager: an organization whose members were
 * never provisioned has no session roles to check, so a System Manager gate could
 * never be satisfied by exactly the accounts that need this call.
 */
export async function POST(request: NextRequest) {
  const session = await requireSession(request);
  if (session instanceof NextResponse) return session;

  const actor = await getTeamMemberForSession(session);
  const forbidden = requireTeamAdmin(session, actor);
  if (forbidden) return forbidden;

  if (!isPostgresStoreEnabled()) {
    return NextResponse.json({ error: "DATABASE_URL required" }, { status: 503 });
  }

  const orgId = orgIdFromSessionOrDefault(session);
  const members = await prisma.teamMember.findMany({ where: { orgId } });

  const results = [];
  for (const member of members) {
    const result = await ensureErpnextIdentityForMember({
      flowUserId: member.userId,
      email: member.email,
      name: member.name,
      role: normalizeOrgRole(member.role) ?? "member",
    });

    // A membership can name an ERP user the site has never heard of, which is what
    // makes the account look provisioned while every data call fails closed.
    if (result.erpnextUserId && member.erpnextUserId !== result.erpnextUserId) {
      await prisma.teamMember.update({
        where: { id: member.id },
        data: { erpnextUserId: result.erpnextUserId },
      });
    }

    invalidateSnapshotForUser(orgId, member.userId);
    results.push(result);
  }

  invalidateCache("modules:");
  return NextResponse.json({ orgId, results });
}

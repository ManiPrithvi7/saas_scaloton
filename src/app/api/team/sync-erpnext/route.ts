import type { NextRequest } from "next/server";
import { NextResponse } from "next/server";
import { isSystemManager } from "@/lib/auth/require-system-manager";
import { isPostgresStoreEnabled, prisma } from "@/lib/users/db";
import { orgIdFromSessionOrDefault, requireSession } from "@/lib/modules/api-auth";
import { getTeamMemberForSession, requireTeamAdmin } from "@/lib/team/api-auth";
import { getTeamMemberByUserId } from "@/lib/team/members";
import { listERPNextUsers } from "@/lib/team/erpnext-sync";
import { invalidateSnapshotForUser } from "@/lib/auth/session-snapshot";

export async function POST(request: NextRequest) {
  const session = await requireSession(request);
  if (session instanceof NextResponse) return session;

  const actor = await getTeamMemberForSession(session);
  const forbidden = requireTeamAdmin(session, actor);
  if (forbidden) return forbidden;

  if (!isSystemManager(session)) {
    return NextResponse.json({ error: "System Manager role required" }, { status: 403 });
  }

  if (!isPostgresStoreEnabled()) {
    return NextResponse.json({ error: "DATABASE_URL required" }, { status: 503 });
  }

  const orgId = orgIdFromSessionOrDefault(session);
  const erpUsers = await listERPNextUsers();
  let created = 0;
  let skipped = 0;

  for (const erpUser of erpUsers) {
    const email = erpUser.email?.trim().toLowerCase();
    if (!email) {
      skipped++;
      continue;
    }

    const neonUser = await prisma.user.findUnique({ where: { email } });
    if (!neonUser) {
      skipped++;
      continue;
    }

    const existing = await getTeamMemberByUserId(neonUser.id, orgId);
    if (existing) {
      skipped++;
      continue;
    }

    await prisma.teamMember.create({
      data: {
        orgId,
        userId: neonUser.id,
        email,
        name: erpUser.full_name ?? neonUser.name,
        role: "member",
        status: "active",
        activatedAt: new Date(),
        erpnextUserId: erpUser.name ?? neonUser.erpnextUserId,
      },
    });
    created++;
    // First membership for this person: a snapshot built before the create still
    // says "no member row", and that is a denial that would outlive the grant.
    invalidateSnapshotForUser(orgId, neonUser.id);
  }

  return NextResponse.json({ ok: true, created, skipped });
}

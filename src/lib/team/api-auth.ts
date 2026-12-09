import type { Session } from "next-auth";
import { NextResponse } from "next/server";
import { orgIdFromSession } from "@/lib/settings/org-context";
import { isOrgAdminOrManager, isOrgRole, normalizeOrgRole, type OrgRole } from "@/lib/team/roles";
import {
  getTeamMemberByUserId,
  type TeamMemberRecord,
} from "@/lib/team/members";
import { canManageMember } from "@/lib/team/roles";
import { isPostgresStoreEnabled } from "@/lib/users/db";

export async function getTeamMemberForSession(session: Session): Promise<TeamMemberRecord | null> {
  if (!session.user?.id) return null;
  if (!isPostgresStoreEnabled()) return null;
  const orgId = orgIdFromSession(session);
  if (!orgId) return null;
  return getTeamMemberByUserId(session.user.id, orgId);
}

export function requireTeamAdminOrManager(
  _session: Session,
  member: TeamMemberRecord | null
): NextResponse | null {
  if (member && isOrgAdminOrManager(member.role)) return null;
  return NextResponse.json({ error: "Organization admin or manager required" }, { status: 403 });
}

export function requireTeamAdmin(
  _session: Session,
  member: TeamMemberRecord | null
): NextResponse | null {
  if (member?.role === "org_admin") return null;
  return NextResponse.json({ error: "Organization admin required" }, { status: 403 });
}

export function requireCanEditMember(
  actor: TeamMemberRecord | null,
  target: TeamMemberRecord,
  session: Session
): NextResponse | null {
  if (!actor) {
    return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  }
  const orgId = orgIdFromSession(session);
  if (!orgId || actor.orgId !== orgId || target.orgId !== orgId) {
    return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  }
  if (actor.userId === target.userId) {
    return NextResponse.json({ error: "Cannot edit your own membership" }, { status: 403 });
  }
  const actorRole = normalizeOrgRole(actor.role);
  const targetRole = normalizeOrgRole(target.role);
  if (!actorRole || !targetRole || !canManageMember(actorRole, targetRole)) {
    return NextResponse.json({ error: "Insufficient role to manage this member" }, { status: 403 });
  }
  return null;
}

export function toOrgRole(role: string): OrgRole | null {
  return normalizeOrgRole(role);
}

export function isTeamRole(value: string): value is OrgRole {
  return isOrgRole(value) || normalizeOrgRole(value) !== null;
}

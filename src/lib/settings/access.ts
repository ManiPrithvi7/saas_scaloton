import type { Session } from "next-auth";
import { NextResponse } from "next/server";
import { orgIdFromSession } from "@/lib/settings/org-context";
import type { TeamMemberRecord } from "@/lib/team/members";
import { getTeamMemberByUserId } from "@/lib/team/members";

export type { SettingsSection } from "@/lib/settings/access-shared";
export {
  canAccessSettingsSection,
  getDefaultSettingsPath,
  isOrgAdmin,
  isOrgAdminOrManagerRole,
} from "@/lib/settings/access-shared";

export async function getOrgMemberForSession(
  session: Session
): Promise<TeamMemberRecord | null> {
  const userId = session.user?.id;
  const orgId = orgIdFromSession(session);
  if (!userId || !orgId) return null;
  return getTeamMemberByUserId(userId, orgId);
}

export function requireOrgAdminResponse(
  member: TeamMemberRecord | null,
  orgId: string
): NextResponse | null {
  if (!member || member.orgId !== orgId || member.role !== "org_admin") {
    return NextResponse.json({ error: "Organization admin required" }, { status: 403 });
  }
  return null;
}

export async function requireOrgAdminMember(
  session: Session,
  orgId: string
): Promise<TeamMemberRecord | NextResponse> {
  const member = await getOrgMemberForSession(session);
  const forbidden = requireOrgAdminResponse(member, orgId);
  if (forbidden) return forbidden;
  return member!;
}

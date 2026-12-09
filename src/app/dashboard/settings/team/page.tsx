import { getAppSession } from "@/lib/auth";
import { listTeamMembers } from "@/lib/team/members";
import { TeamMemberList } from "@/components/team/TeamMemberList";
import { orgIdFromSession } from "@/lib/settings/org-context";

export default async function SettingsTeamPage() {
  const session = await getAppSession();
  const orgId = orgIdFromSession(session!) ?? "org_default";
  const members = await listTeamMembers(orgId);

  const rows = members.map((m) => ({
    id: m.id,
    userId: m.userId,
    email: m.email,
    name: m.name,
    role: m.role,
    status: m.status,
    invitedAt: m.invitedAt.toISOString(),
    activatedAt: m.activatedAt?.toISOString() ?? null,
  }));

  return <TeamMemberList members={rows} />;
}

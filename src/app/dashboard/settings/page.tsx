import { redirect } from "next/navigation";
import { getAppSession } from "@/lib/auth";
import { getTeamMemberForSession } from "@/lib/team/api-auth";
import { getDefaultSettingsPath } from "@/lib/settings/access";
import { orgRoleFromSession } from "@/lib/settings/org-context";

export default async function SettingsIndexPage() {
  const session = await getAppSession();
  if (!session) redirect("/");

  const member = await getTeamMemberForSession(session);
  const orgRole = member?.role ?? orgRoleFromSession(session);
  redirect(getDefaultSettingsPath(orgRole));
}

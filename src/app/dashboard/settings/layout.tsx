import { redirect } from "next/navigation";
import Link from "next/link";
import { getAppSession } from "@/lib/auth";
import { getTeamMemberForSession } from "@/lib/team/api-auth";
import { isOrgAdminOrManagerRole } from "@/lib/settings/access";
import { orgRoleFromSession } from "@/lib/settings/org-context";

export default async function SettingsLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  const session = await getAppSession();
  if (!session) redirect("/");

  const member = await getTeamMemberForSession(session);
  const orgRole = member?.role ?? orgRoleFromSession(session);

  if (!isOrgAdminOrManagerRole(orgRole)) {
    return (
      <div className="max-w-lg mx-auto mt-12 p-6 border border-[var(--border)] rounded-[var(--radius-md)] bg-[var(--surface)]">
        <h1 className="text-lg font-semibold mb-2">Settings access required</h1>
        <p className="text-sm text-[var(--text-secondary)] mb-4">
          You need Admin or Manager role to access settings.
        </p>
        <Link href="/dashboard" className="fo-btn fo-btn-secondary text-sm">
          Back to dashboard
        </Link>
      </div>
    );
  }

  return <div className="mx-auto max-w-6xl">{children}</div>;
}

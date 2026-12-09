import Link from "next/link";
import { redirect } from "next/navigation";
import { getAppSession } from "@/lib/auth";
import { getTeamMemberForSession } from "@/lib/team/api-auth";
import { isOrgAdmin } from "@/lib/settings/access";

export default async function CustomModulesSettingsLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  const session = await getAppSession();
  if (!session) redirect("/");

  const member = await getTeamMemberForSession(session);
  if (!isOrgAdmin(member?.role)) {
    return (
      <div className="max-w-lg p-6 border border-[var(--border)] rounded-[var(--radius-md)] bg-[var(--surface)]">
        <h2 className="text-lg font-semibold mb-2">Admin access required</h2>
        <p className="text-sm text-[var(--text-secondary)] mb-4">
          You need Organization Admin role to manage custom modules.
        </p>
        <Link
          href="/dashboard/settings/team"
          className="fo-btn fo-btn-secondary text-sm"
        >
          Go to team settings
        </Link>
      </div>
    );
  }

  return <>{children}</>;
}

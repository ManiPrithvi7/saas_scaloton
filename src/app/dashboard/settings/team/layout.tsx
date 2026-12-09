import { redirect } from "next/navigation";
import Link from "next/link";
import { getAppSession } from "@/lib/auth";
import { getTeamMemberForSession, requireTeamAdminOrManager } from "@/lib/team/api-auth";
import { PageHeader } from "@/components/ui/PageHeader";

export default async function SettingsTeamLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  const session = await getAppSession();
  if (!session) redirect("/");

  const member = await getTeamMemberForSession(session);
  const forbidden = requireTeamAdminOrManager(session, member);
  if (forbidden) {
    return (
      <div className="max-w-lg p-6 border border-[var(--border)] rounded-[var(--radius-md)] bg-[var(--surface)]">
        <h2 className="text-lg font-semibold mb-2">Team access required</h2>
        <p className="text-sm text-[var(--text-secondary)] mb-4">
          You need Admin or Manager role to manage team members.
        </p>
        <Link href="/dashboard" className="fo-btn fo-btn-secondary text-sm">
          Back to dashboard
        </Link>
      </div>
    );
  }

  return (
    <div>
      <PageHeader
        title="Users & Roles"
        description="Members, roles, and module access"
        actions={
          <>
            <Link
              href="/dashboard/settings/team/roles"
              className="fo-btn fo-btn-secondary text-sm"
            >
              Roles
            </Link>
            <Link
              href="/dashboard/settings/team/invite"
              className="fo-btn fo-btn-primary text-sm"
            >
              Invite member
            </Link>
          </>
        }
      />
      {children}
    </div>
  );
}

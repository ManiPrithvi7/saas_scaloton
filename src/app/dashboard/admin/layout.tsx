import { redirect } from "next/navigation";
import { getAppSession } from "@/lib/auth";
import { isSystemManager } from "@/lib/auth/require-system-manager";
import Link from "next/link";

export default async function AdminLayout({ children }: { children: React.ReactNode }) {
  const session = await getAppSession();
  if (!session) redirect("/");

  if (!isSystemManager(session)) {
    return (
      <div className="max-w-lg mx-auto mt-12 p-6 border border-[var(--border)] rounded-[var(--radius-md)] bg-[var(--surface)]">
        <h1 className="text-lg font-semibold mb-2">Admin access required</h1>
        <p className="text-sm text-[var(--text-secondary)] mb-4">
          You need the System Manager role in ERPNext to manage custom modules.
        </p>
        <Link href="/dashboard" className="fo-btn fo-btn-secondary text-sm">
          Back to dashboard
        </Link>
      </div>
    );
  }

  return (
    <div className="max-w-5xl mx-auto space-y-6">
      <div className="flex items-center justify-between">
        <div>
          <h1 className="text-xl font-semibold tracking-[-0.3px]">Admin</h1>
          <p className="text-sm text-[var(--text-secondary)]">Custom modules and DocTypes</p>
        </div>
        <Link href="/dashboard" className="text-sm text-[var(--text-secondary)] hover:text-[var(--text-primary)]">
          ← Dashboard
        </Link>
      </div>
      {children}
    </div>
  );
}

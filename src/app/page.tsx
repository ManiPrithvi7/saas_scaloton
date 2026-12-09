import Link from "next/link";
import { redirect } from "next/navigation";
import { getAppSession, redirectStaleSessionToSignOut } from "@/lib/auth";
import { SignInForm } from "@/components/sign-in-form";

export default async function HomePage({
  searchParams,
}: {
  searchParams: Promise<{ relogin?: string }>;
}) {
  const session = await getAppSession();
  if (session) redirect("/dashboard");

  await redirectStaleSessionToSignOut();

  const params = await searchParams;
  const showReloginNotice = params.relogin === "1";

  return (
    <div className="flex min-h-screen flex-col items-center justify-center bg-[var(--bg)] px-4">
      <main className="w-full max-w-sm space-y-6 fo-card p-8">
        <div className="text-center space-y-1">
          <div className="mx-auto mb-2 flex h-12 w-12 items-center justify-center rounded-[10px] bg-[var(--accent)] text-white font-bold">
            F
          </div>
          <h1 className="text-center text-[20px] font-semibold text-[var(--text-primary)]">
            Sign in
          </h1>
          <p className="text-center text-[12.5px] text-[var(--text-secondary)]">
            Sign in with your email or Login ID. Team members use credentials from your admin.
          </p>
        </div>
        {showReloginNotice ? (
          <p className="rounded-[var(--radius-sm)] border border-[var(--warning)] bg-[var(--warning-bg)] px-3 py-2 text-[12.5px] text-[var(--text-secondary)]">
            Your session was refreshed for the new organization model. Please sign in again.
          </p>
        ) : null}
        <SignInForm />
        <p className="text-center text-[12.5px] text-[var(--text-secondary)]">
          Setting up a workspace?{" "}
          <Link href="/signup" className="font-medium text-[var(--accent)] hover:underline">
            Create admin account
          </Link>
        </p>
      </main>
    </div>
  );
}

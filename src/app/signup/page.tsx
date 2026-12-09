import { redirect } from "next/navigation";
import Link from "next/link";
import { getAppSession, redirectStaleSessionToSignOut } from "@/lib/auth";
import { SignUpForm } from "@/components/sign-up-form";

export default async function SignUpPage() {
  const session = await getAppSession();
  if (session) redirect("/dashboard");

  await redirectStaleSessionToSignOut("/signup");

  return (
    <div className="flex min-h-screen flex-col items-center justify-center bg-[var(--bg)] px-4">
      <main className="w-full max-w-sm space-y-6 fo-card p-8">
        <div className="text-center space-y-1">
          <div className="mx-auto mb-2 flex h-12 w-12 items-center justify-center rounded-[10px] bg-[var(--ai-light)] text-[var(--ai)] font-bold">
            ✦
          </div>
          <h1 className="text-center text-[20px] font-semibold text-[var(--text-primary)]">
            Create account
          </h1>
          <p className="text-center text-[12.5px] text-[var(--text-secondary)]">
            Create an admin account for your workspace. Team members are invited separately.
          </p>
        </div>
        <SignUpForm />
        <p className="text-center text-[12px] text-[var(--text-tertiary)]">
          <Link href="/" className="hover:underline">← Back to sign in</Link>
        </p>
      </main>
    </div>
  );
}

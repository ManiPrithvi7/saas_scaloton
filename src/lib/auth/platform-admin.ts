import type { Session } from "next-auth";

/**
 * Platform Admin is an explicit, server-side allowlist. It deliberately does not
 * read ERPNext roles: a tenant `org_admin` used to be mapped to `System Manager`,
 * so role membership alone cannot prove platform authority. Only the internal ops
 * identities named here may publish custom DocTypes/Workflows.
 *
 * Configure with `PLATFORM_ADMIN_EMAILS` and/or `PLATFORM_ADMIN_USER_IDS`
 * (comma-separated). Both are compared case-insensitively for email, exactly for
 * the FlowOS user id.
 */
function parseAllowlist(value: string | undefined): string[] {
  return (value ?? "")
    .split(",")
    .map((entry) => entry.trim())
    .filter(Boolean);
}

export type PlatformAdminIdentity = {
  email?: string | null;
  userId?: string | null;
};

export function isPlatformAdminIdentity(identity: PlatformAdminIdentity): boolean {
  const email = identity.email?.trim().toLowerCase();
  const userId = identity.userId?.trim();

  if (email) {
    const emails = parseAllowlist(process.env.PLATFORM_ADMIN_EMAILS).map((entry) =>
      entry.toLowerCase()
    );
    if (emails.includes(email)) return true;
  }

  if (userId) {
    const ids = parseAllowlist(process.env.PLATFORM_ADMIN_USER_IDS);
    if (ids.includes(userId)) return true;
  }

  return false;
}

export function isPlatformAdmin(session: Session): boolean {
  return isPlatformAdminIdentity({
    email: session.user?.email,
    userId: session.user?.id,
  });
}

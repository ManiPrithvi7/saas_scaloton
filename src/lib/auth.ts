import type { NextAuthOptions, Session } from "next-auth";
import type { JWT } from "next-auth/jwt";
import { getToken } from "next-auth/jwt";
import { getServerSession } from "next-auth/next";
import type { NextRequest } from "next/server";
import { cookies, headers } from "next/headers";
import CredentialsProvider from "next-auth/providers/credentials";
import { syncErpnextUserForFlowUser, type ErpnextLoginResult } from "@/lib/auth/erpnext-login";
import { createOrganizationForSignup } from "@/lib/organizations/org";
import {
  activateMemberOnLogin,
  resolveMembershipForLogin,
  type TeamMemberRecord,
} from "@/lib/team/members";
import { createERPNextUser, provisionErpnextApiKeys, syncErpnextUserRoles } from "@/lib/team/erpnext-sync";
import { isErpnextAvailable } from "@/lib/erpnext/client-factory";
import { normalizeOrgRole, type OrgRole } from "@/lib/team/roles";
import { hashPassword, verifyPassword } from "@/lib/users/password";
import { findUserByEmail, findUserById, findUserByLogin, upsertUser } from "@/lib/users/store";
import { isPostgresStoreEnabled } from "@/lib/users/db";

function resolveUserId(token: JWT): string | null {
  if (typeof token.id === "string" && token.id) return token.id;
  if (typeof token.email === "string" && token.email) return userIdFromEmail(token.email);
  return null;
}

function sessionFromToken(token: JWT | null): Session | null {
  if (!token) return null;
  const id = resolveUserId(token);
  if (!id) return null;
  const orgId = (token.orgId as string | undefined) ?? (token.activeOrgId as string | undefined);
  if (!orgId) return null;
  return {
    expires: token.exp ? new Date((token.exp as number) * 1000).toISOString() : new Date(0).toISOString(),
    user: {
      id,
      email: (token.email as string | null) ?? null,
      name: (token.name as string | null) ?? null,
      erpnextUserId: (token.erpnextUserId as string | null) ?? null,
      roles: (token.roles as string[]) ?? [],
      orgId,
      orgRole: (token.orgRole as OrgRole | undefined) ?? undefined,
      activeOrgId: (token.activeOrgId as string | undefined) ?? orgId,
    },
  };
}

async function authRequestFromHeaders(): Promise<NextRequest> {
  const cookieStore = await cookies();
  const headerStore = await headers();
  return {
    cookies: Object.fromEntries(cookieStore.getAll().map((c) => [c.name, c.value])),
    headers: Object.fromEntries(headerStore.entries()),
  } as unknown as NextRequest;
}

/**
 * Resolve session in Route Handlers and Server Components.
 * Prefer JWT cookies (same path as middleware) so API routes match /api/auth/session.
 */
export async function getAppSession(request?: NextRequest): Promise<Session | null> {
  const secret = process.env.NEXTAUTH_SECRET;
  if (!secret) return null;

  const req = request ?? (await authRequestFromHeaders());
  const token = await getToken({ req, secret });
  const fromToken = sessionFromToken(token);
  if (fromToken) return fromToken;

  const session = await getServerSession(authOptions);
  if (!session?.user) return null;
  if (!session.user.id && session.user.email) {
    session.user.id = userIdFromEmail(session.user.email);
  }
  if (!session.user.orgId) return null;
  return session.user.id ? session : null;
}

/** Clear cookies when JWT exists but lacks orgId (pre-org migration sessions). */
export async function redirectStaleSessionToSignOut(callbackUrl = "/?relogin=1"): Promise<void> {
  const appSession = await getAppSession();
  if (appSession) return;

  const legacy = await getServerSession(authOptions);
  if (legacy?.user) {
    const { redirect } = await import("next/navigation");
    redirect(`/api/auth/signout?callbackUrl=${encodeURIComponent(callbackUrl)}`);
  }
}

function normalizeEmail(email: string): string {
  return email.trim().toLowerCase();
}

function userIdFromEmail(email: string): string {
  return `user-${Buffer.from(normalizeEmail(email)).toString("base64url").slice(0, 12)}`;
}

type AuthUserPayload = {
  id: string;
  email: string;
  name: string;
  erpnextUserId?: string | null;
  roles: string[];
  orgId: string;
  orgRole: OrgRole;
  activeOrgId: string;
};

function authPayloadFromMembership(params: {
  id: string;
  email: string;
  name: string;
  erpnextUserId?: string | null;
  roles: string[];
  orgId: string;
  orgRole: string;
}): AuthUserPayload {
  return {
    id: params.id,
    email: params.email,
    name: params.name,
    erpnextUserId: params.erpnextUserId ?? null,
    roles: params.roles,
    orgId: params.orgId,
    orgRole: params.orgRole as OrgRole,
    activeOrgId: params.orgId,
  };
}

async function ensureErpnextUserForSignup(params: {
  flowUserId: string;
  email: string;
  name: string;
  password: string;
  role: OrgRole;
}): Promise<ErpnextLoginResult | null> {
  if (!(await isErpnextAvailable())) {
    console.warn("[auth] ERPNext unavailable; skipping user sync for", params.email);
    return null;
  }

  const existing = await syncErpnextUserForFlowUser(params);
  if (existing) {
    try {
      const roles = await syncErpnextUserRoles(existing.erpnextUserId, params.role);
      return { ...existing, roles };
    } catch (err) {
      console.error(
        "[auth] ERPNext role sync failed:",
        err instanceof Error ? err.message : err
      );
      return existing;
    }
  }

  try {
    const created = await createERPNextUser({
      userId: params.flowUserId,
      name: params.name,
      email: params.email,
      password: params.password,
      role: params.role,
    });
    await provisionErpnextApiKeys(params.flowUserId, created.erpnextUserId);
    return {
      erpnextUserId: created.erpnextUserId,
      fullName: params.name,
      roles: created.roles,
    };
  } catch (err) {
    console.error(
      "[auth] ERPNext user provisioning failed:",
      err instanceof Error ? err.message : err
    );
    return null;
  }
}

async function provisionErpnextUserForNewAccount(params: {
  flowUserId: string;
  email: string;
  name: string;
  password: string;
  role: OrgRole;
}): Promise<ErpnextLoginResult | null> {
  if (!(await isErpnextAvailable())) {
    console.warn("[auth] ERPNext unavailable; skipping user sync for", params.email);
    return null;
  }

  // A brand-new account has no ERPNext user yet, so the login probe would
  // only burn a slow failed-login round trip before creating the user.
  try {
    const created = await createERPNextUser({
      userId: params.flowUserId,
      name: params.name,
      email: params.email,
      password: params.password,
      role: params.role,
    });
    await provisionErpnextApiKeys(params.flowUserId, created.erpnextUserId);
    return {
      erpnextUserId: created.erpnextUserId,
      fullName: params.name,
      roles: created.roles,
    };
  } catch (err) {
    console.error(
      "[auth] ERPNext user provisioning failed:",
      err instanceof Error ? err.message : err
    );
    return null;
  }
}

async function ensureOrgMembershipForSignup(params: {
  userId: string;
  email: string;
  name: string;
  companyName?: string;
  erpnextUserId?: string | null;
}): Promise<TeamMemberRecord> {
  const existing = await resolveMembershipForLogin(params.userId);
  if (existing) return existing;

  const orgDisplayName = params.companyName ?? `${params.name}'s Organization`;
  const { member } = await createOrganizationForSignup({
    name: orgDisplayName,
    ownerId: params.userId,
    ownerEmail: params.email,
    ownerName: params.name,
    erpnextUserId: params.erpnextUserId,
  });

  return {
    id: member.id,
    orgId: member.orgId,
    userId: member.userId,
    email: member.email,
    name: member.name,
    role: member.role,
    status: member.status,
    invitedBy: member.invitedBy,
    invitedAt: member.invitedAt,
    activatedAt: member.activatedAt,
    moduleAccess: member.moduleAccess,
    erpnextUserId: member.erpnextUserId,
    createdAt: member.createdAt,
    updatedAt: member.updatedAt,
  };
}

function authSetupError(err: unknown, fallback: string): Error {
  const message = err instanceof Error ? err.message : fallback;
  if (message.includes("Can't reach database")) {
    return new Error("Database is unreachable. Check DATABASE_URL and try again.");
  }
  return new Error(message || fallback);
}

export const authOptions: NextAuthOptions = {
  providers: [
    CredentialsProvider({
      name: "Credentials",
      credentials: {
        email: { label: "Email or Login ID", type: "text" },
        password: { label: "Password", type: "password" },
        name: { label: "Name", type: "text" },
        companyName: { label: "Company name", type: "text" },
      },
      async authorize(credentials) {
        if (!credentials?.email || !credentials?.password) return null;

        const login = String(credentials.email).trim();
        const password = String(credentials.password);
        const signupName =
          credentials.name && String(credentials.name).trim()
            ? String(credentials.name).trim()
            : undefined;
        const companyName =
          credentials.companyName && String(credentials.companyName).trim()
            ? String(credentials.companyName).trim()
            : undefined;

        let existing = await findUserByLogin(login);

        if (existing) {
          if (!existing.passwordHash) return null;
          const valid = await verifyPassword(password, existing.passwordHash);
          if (!valid) {
            if (signupName) {
              throw new Error(
                "That email is already registered. Sign in with your existing password instead."
              );
            }
            return null;
          }

          let membership = isPostgresStoreEnabled()
            ? await resolveMembershipForLogin(existing.id)
            : null;

          if (membership?.status === "inactive") return null;

          const erpSync = await ensureErpnextUserForSignup({
            flowUserId: existing.id,
            email: existing.email,
            name: signupName ?? existing.name,
            password,
            role: normalizeOrgRole(membership?.role ?? "") ?? "org_admin",
          });

          if (!erpSync && process.env.REQUIRE_ERPNEXT_LOGIN === "true") {
            throw new Error("Could not connect to ERPNext. Check ERNEXT_URL and try again.");
          }

          const updated = await upsertUser({
            id: existing.id,
            email: existing.email,
            name: erpSync?.fullName ?? signupName ?? existing.name,
            erpnextUserId: erpSync?.erpnextUserId ?? existing.erpnextUserId ?? null,
            erpnextRoles: erpSync?.roles ?? existing.erpnextRoles ?? [],
          });

          await activateMemberOnLogin(existing.id);

          if (isPostgresStoreEnabled() && !membership) {
            try {
              membership = await ensureOrgMembershipForSignup({
                userId: existing.id,
                email: existing.email,
                name: signupName ?? updated.name,
                companyName,
                erpnextUserId: updated.erpnextUserId ?? erpSync?.erpnextUserId,
              });
            } catch (err) {
              console.error("[auth] organization setup failed:", err);
              throw authSetupError(err, "Could not finish account setup. Try again.");
            }
          }

          if (isPostgresStoreEnabled() && !membership) {
            throw new Error("Account setup is incomplete. Contact support or try again.");
          }

          const roles = updated.erpnextRoles ?? erpSync?.roles ?? [];
          const orgId = membership?.orgId ?? "org_default";
          const orgRole = membership?.role ?? "member";

          return authPayloadFromMembership({
            id: existing.id,
            email: existing.email,
            name: updated.name,
            erpnextUserId: updated.erpnextUserId ?? erpSync?.erpnextUserId ?? null,
            roles,
            orgId,
            orgRole,
          });
        }

        if (!signupName) return null;

        const email = normalizeEmail(login);
        if (!email.includes("@")) return null;

        if (await findUserByEmail(email)) return null;

        const userId = userIdFromEmail(email);
        const erpSync = await provisionErpnextUserForNewAccount({
          flowUserId: userId,
          email,
          name: signupName,
          password,
          role: "org_admin",
        });

        if (!erpSync && process.env.REQUIRE_ERPNEXT_LOGIN === "true") {
          throw new Error("Could not connect to ERPNext. Check ERNEXT_URL and try again.");
        }

        const passwordHash = await hashPassword(password);
        const created = await upsertUser({
          id: userId,
          email,
          name: erpSync?.fullName ?? signupName,
          passwordHash,
          erpnextUserId: erpSync?.erpnextUserId ?? null,
          erpnextRoles: erpSync?.roles ?? [],
        });

        let member: TeamMemberRecord;
        try {
          member = await ensureOrgMembershipForSignup({
            userId,
            email,
            name: created.name,
            companyName,
            erpnextUserId: created.erpnextUserId,
          });
        } catch (err) {
          console.error("[auth] organization setup failed:", err);
          throw authSetupError(err, "Could not create organization. Try again.");
        }

        const roles = created.erpnextRoles ?? erpSync?.roles ?? [];

        return authPayloadFromMembership({
          id: userId,
          email,
          name: created.name,
          erpnextUserId: created.erpnextUserId ?? erpSync?.erpnextUserId ?? null,
          roles,
          orgId: member.orgId,
          orgRole: member.role,
        });
      },
    }),
  ],
  session: { strategy: "jwt", maxAge: 30 * 24 * 60 * 60 },
  pages: { signIn: "/" },
  callbacks: {
    async jwt({ token, user }) {
      if (user) {
        const u = user as AuthUserPayload;
        token.id = u.id;
        token.erpnextUserId = u.erpnextUserId ?? null;
        token.roles = u.roles ?? [];
        token.orgId = u.orgId;
        token.orgRole = u.orgRole;
        token.activeOrgId = u.activeOrgId;
      } else {
        if (!token.id && typeof token.email === "string") {
          token.id = userIdFromEmail(token.email);
        }
        if (!token.orgId && typeof token.id === "string" && isPostgresStoreEnabled()) {
          const membership = await resolveMembershipForLogin(token.id);
          if (membership) {
            token.orgId = membership.orgId;
            token.orgRole = membership.role as OrgRole;
            token.activeOrgId = membership.orgId;
          }
        }
        // A token minted while provisioning failed keeps null for its whole 30-day
        // life, so an account granted an ERP identity later would still read as
        // unconnected. orgId already backfills the same way.
        if (
          token.erpnextUserId == null &&
          typeof token.id === "string" &&
          isPostgresStoreEnabled()
        ) {
          const stored = await findUserById(token.id);
          if (stored?.erpnextUserId) {
            token.erpnextUserId = stored.erpnextUserId;
            token.roles = stored.erpnextRoles ?? [];
          }
        }
      }
      return token;
    },
    async session({ session, token }) {
      if (session.user) {
        session.user.id = resolveUserId(token) ?? undefined;
        session.user.erpnextUserId = (token.erpnextUserId as string | null) ?? null;
        session.user.roles = (token.roles as string[]) ?? [];
        session.user.orgId = (token.orgId as string | undefined) ?? undefined;
        session.user.orgRole = (token.orgRole as OrgRole | undefined) ?? undefined;
        session.user.activeOrgId =
          (token.activeOrgId as string | undefined) ?? (token.orgId as string | undefined);
      }
      return session;
    },
  },
  secret: process.env.NEXTAUTH_SECRET,
};

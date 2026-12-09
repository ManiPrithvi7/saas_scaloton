import type { Session } from "next-auth";

/** Active org from session. Returns null when legacy JWT lacks org fields — caller should force re-login. */
export function orgIdFromSession(session: Session): string | null {
  return session.user.orgId ?? session.user.activeOrgId ?? null;
}

export function orgRoleFromSession(session: Session): string | null {
  return session.user.orgRole ?? null;
}

/** Reserved for future ERPNext row-level org filtering on a shared site. */
export function resolveErpnextOrgFilter(_orgId: string): undefined {
  return undefined;
}

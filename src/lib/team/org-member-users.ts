import type { Session } from "next-auth";
import { getCached, setCached } from "@/lib/erpnext/cache";
import type { LinkSearchPayload } from "@/lib/erpnext/link-options-cache";
import { dataCacheScope, orgCacheScopeForSession } from "@/lib/erpnext/org-scope";
import { orgIdFromSession } from "@/lib/settings/org-context";
import { isOrgScopedUserLink } from "@/lib/team/link-scope";
import { isPostgresStoreEnabled, prisma } from "@/lib/users/db";

const ORG_MEMBER_USERS_TTL_MS = 5 * 60 * 1000;

export type OrgMemberUserOption = {
  value: string;
  description: string;
};

/** Cache scope suffix for User link fields — isolates lists per organization. */
export function orgUserLinkCacheScope(session: Session): string {
  const orgId = orgIdFromSession(session);
  return orgId ? `org:${orgId}` : `user:${session.user?.id ?? "anonymous"}`;
}

/**
 * The scope segment every link-search key has to carry, so a list seeded during
 * SSR and the same list fetched by /api/erpnext/link-search land on one key.
 * Without an org segment two organizations share one cached option list.
 */
export function linkSearchOrgScope(session: Session, linkDoctype: string): string {
  if (isOrgScopedUserLink(linkDoctype)) {
    return `${orgCacheScopeForSession(session)}:${orgUserLinkCacheScope(session)}`;
  }
  return dataCacheScope(session, linkDoctype);
}

function orgMemberUsersCacheKey(orgId: string): string {
  return `org-member-users:v1:${orgId}`;
}

function sessionFallbackUser(session: Session): OrgMemberUserOption | null {
  const value = session.user?.erpnextUserId ?? session.user?.email;
  if (!value) return null;
  return { value, description: session.user?.name ?? value };
}

async function loadOrgMemberUserOptions(orgId: string): Promise<OrgMemberUserOption[]> {
  if (!isPostgresStoreEnabled()) return [];

  const rows = await prisma.teamMember.findMany({
    where: { orgId, status: "active" },
    include: { user: { select: { erpnextUserId: true, email: true, name: true } } },
    orderBy: [{ name: "asc" }],
  });

  const seen = new Set<string>();
  const options: OrgMemberUserOption[] = [];

  for (const row of rows) {
    const value =
      row.erpnextUserId?.trim() ||
      row.user?.erpnextUserId?.trim() ||
      row.email?.trim() ||
      row.user?.email?.trim() ||
      "";
    if (!value || seen.has(value)) continue;
    seen.add(value);
    options.push({
      value,
      description: row.name?.trim() || row.user?.name?.trim() || value,
    });
  }

  return options;
}

/** Active org members mapped to ERPNext User link values (email / erpnext user id). */
export async function getOrgMemberUserOptions(orgId: string): Promise<OrgMemberUserOption[]> {
  const cacheKey = orgMemberUsersCacheKey(orgId);
  const hit = getCached<OrgMemberUserOption[]>(cacheKey);
  if (hit) return hit;

  const options = await loadOrgMemberUserOptions(orgId);
  setCached(cacheKey, options, ORG_MEMBER_USERS_TTL_MS);
  return options;
}

export function filterOrgMemberUserOptions(
  options: OrgMemberUserOption[],
  q: string,
  limit = 20
): LinkSearchPayload {
  const needle = q.trim().toLowerCase();
  const results = options
    .filter((row) => {
      if (!needle) return true;
      return (
        row.value.toLowerCase().includes(needle) ||
        row.description.toLowerCase().includes(needle)
      );
    })
    .slice(0, limit)
    .map((row) => ({ value: row.value, description: row.description }));

  return { results };
}

/** User link-search restricted to the signed-in organization's active members. */
export async function searchOrgMemberUserLinks(
  session: Session,
  q: string,
  limit = 20
): Promise<LinkSearchPayload> {
  const orgId = orgIdFromSession(session);
  if (!orgId) {
    const fallback = sessionFallbackUser(session);
    return fallback ? { results: [fallback] } : { results: [] };
  }

  let options = await getOrgMemberUserOptions(orgId);
  if (options.length === 0) {
    const fallback = sessionFallbackUser(session);
    if (fallback) options = [fallback];
  }

  return filterOrgMemberUserOptions(options, q, limit);
}

/** Name list for SSR select / link prefetch on User fields. */
export async function listOrgMemberUserNames(session: Session, limit = 100): Promise<string[]> {
  const payload = await searchOrgMemberUserLinks(session, "", limit);
  return payload.results.map((r) => r.value).filter(Boolean);
}

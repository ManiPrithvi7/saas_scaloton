import type { Session } from "next-auth";
import { fetchPermsWithClient } from "@/lib/auth/permissions";
import {
  evictCached,
  getCached,
  invalidateCache,
  invalidateDocCacheForDoctype,
  invalidateDocCacheForUser,
  keysWithPrefix,
  refreshInFlight,
  setCached,
} from "@/lib/erpnext/cache";
import type { ERPNextClientInstance } from "@/lib/erpnext/client-factory";
import { orgCompanyForSession } from "@/lib/erpnext/org-scope";
import { orgIdFromSession, orgRoleFromSession } from "@/lib/settings/org-context";
import { getTeamMemberByUserId } from "@/lib/team/members";
import { parseModuleAccess } from "@/lib/team/module-access";

export const AUTHZ_SNAPSHOT_PREFIX = "authz:v1:";
export type PermVerb = "read" | "write" | "create" | "delete" | "submit";

/**
 * Grants live as long as the session that produced them. A denial does not: it is
 * the one answer that can be wrong for a reason we cannot observe (an admin
 * granting a role in ERPNext directly), so it is re-probed once it ages past
 * ERPNEXT_AUTHZ_FRESH_MS while every grant next to it stays cached.
 */
export const ERPNEXT_AUTHZ_FRESH_MS = Number(process.env.ERPNEXT_AUTHZ_FRESH_MS) || 15 * 60 * 1000;
const MAX_AUTHZ_MS = 24 * 60 * 60 * 1000;
/** A session whose expiry we cannot parse gets a short fail-safe, not a denial. */
const AUTHZ_FAIL_SAFE_MS = 15 * 60 * 1000;
/** A snapshot outliving the session that made it is the one thing this cache may not do. */
const SESSION_CLOCK_SKEW_MS = 60 * 1000;

const VERB_BITS: Record<PermVerb, number> = {
  read: 1,
  write: 2,
  create: 4,
  delete: 8,
  submit: 16,
};

type VerbEntry = { mask: number; at: number };

export type AuthSnapshot = {
  v: 1;
  /** Opaque per-browser marker. Identity is the key; this is the generation. */
  sid: string;
  orgId: string;
  userId: string;
  orgRole: string | null;
  erpUser: string | null;
  company: string | null;
  moduleAccess: string[] | null;
  verbs: Record<string, VerbEntry>;
  generatedAt: number;
  expiresAt: number;
};

export function snapshotKey(orgId: string, userId: string): string {
  return `${AUTHZ_SNAPSHOT_PREFIX}${encodeURIComponent(orgId)}:${encodeURIComponent(userId)}`;
}

export function maskAllows(mask: number | undefined, verb: PermVerb): boolean {
  return mask !== undefined && (mask & VERB_BITS[verb]) !== 0;
}

/**
 * The memoized mask for a doctype, or undefined when it must be re-probed.
 * A total denial ages out on `freshMs` even though the snapshot around it does
 * not — see ERPNEXT_AUTHZ_FRESH_MS.
 */
export function cachedVerbMask(snapshot: AuthSnapshot, doctype: string): number | undefined {
  const entry = snapshot.verbs[doctype];
  if (!entry) return undefined;
  if (entry.mask === 0 && Date.now() - entry.at > ERPNEXT_AUTHZ_FRESH_MS) return undefined;
  return entry.mask;
}

function bitsFrom(perms: Record<PermVerb, boolean>): number {
  let mask = 0;
  for (const verb of Object.keys(VERB_BITS) as PermVerb[]) {
    if (perms[verb]) mask |= VERB_BITS[verb];
  }
  return mask;
}

function hardTtlMs(session: Session): number {
  const expiresAt = new Date(session.expires as unknown as string | number).getTime();
  if (!Number.isFinite(expiresAt)) return AUTHZ_FAIL_SAFE_MS;
  const remaining = expiresAt - Date.now() - SESSION_CLOCK_SKEW_MS;
  if (remaining < 60_000) return AUTHZ_FAIL_SAFE_MS;
  return Math.min(remaining, MAX_AUTHZ_MS);
}

async function assemble(session: Session, sid: string, ttlMs: number): Promise<AuthSnapshot> {
  const userId = session.user?.id ?? session.user?.email ?? "anonymous";
  const orgId = orgIdFromSession(session) ?? "org_default";
  const [company, member] = await Promise.all([
    orgCompanyForSession(session),
    orgIdFromSession(session)
      ? getTeamMemberByUserId(userId, orgId)
      : Promise.resolve(null),
  ]);
  const now = Date.now();
  return {
    v: 1,
    sid,
    orgId,
    userId,
    orgRole: orgRoleFromSession(session),
    erpUser: session.user?.erpnextUserId ?? null,
    company,
    moduleAccess: parseModuleAccess(member?.moduleAccess),
    verbs: {},
    generatedAt: now,
    expiresAt: now + ttlMs,
  };
}

/**
 * The session's snapshot, built once and reused across every module.
 *
 * `sid` is written into a freshly built entry and left alone afterwards. Two
 * browsers for one person share the entry on purpose — the content is that
 * person's grants in that organization, so it is identical for both. Treating a
 * foreign `sid` as a miss would make each browser rebuild on every request and
 * turn the cache into a self-inflicted outage.
 */
export async function getAuthzSnapshot(session: Session, sid: string | null): Promise<AuthSnapshot> {
  const userId = session.user?.id ?? session.user?.email ?? "anonymous";
  const orgId = orgIdFromSession(session) ?? "org_default";
  const key = snapshotKey(orgId, userId);
  const ttlMs = hardTtlMs(session);

  const hit = getCached<AuthSnapshot>(key);
  if (hit && hit.expiresAt > Date.now()) return hit;

  return refreshInFlight(key, ttlMs, async () => {
    const built = await assemble(session, sid ?? "", ttlMs);
    // Identity errors (not provisioned, secret undecryptable) and transient ERP
    // failures propagate out of assemble's callers and abort the build, so
    // nothing reaches setCached. That is the fail-closed contract, not a fallback.
    return built;
  });
}

/**
 * Probe one doctype under the caller's own ERP key and memoize the answer into
 * the session entry. A yes here is never a grant: the ERP still enforces the
 * request itself, so the worst a wrong entry can do is answer 403 early.
 *
 * The client is a parameter rather than fetched here on purpose — the only other
 * path, `getPermissions`, converts a missing credential into a cached all-denied
 * mask, and an unprovisioned user must not get a permission entry written at all.
 */
export async function snapshotVerbMask(
  session: Session,
  doctype: string,
  client: ERPNextClientInstance
): Promise<number> {
  const snapshot = await getAuthzSnapshot(session, null);
  const memoized = cachedVerbMask(snapshot, doctype);
  if (memoized !== undefined) return memoized;

  const mask = bitsFrom(await fetchPermsWithClient(client, doctype));
  memoizeVerbs(snapshot, { [doctype]: mask });
  return mask;
}

export async function hasSnapshotVerb(
  session: Session,
  doctype: string,
  verb: PermVerb,
  client: ERPNextClientInstance
): Promise<boolean> {
  return maskAllows(await snapshotVerbMask(session, doctype, client), verb);
}

/** Write probe results back without sliding the entry past its session-bound expiry. */
export function memoizeVerbs(snapshot: AuthSnapshot, masks: Record<string, number>): void {
  const ttl = snapshot.expiresAt - Date.now();
  if (ttl <= 0) return;
  const now = Date.now();
  const verbs = { ...snapshot.verbs };
  for (const [doctype, mask] of Object.entries(masks)) {
    verbs[doctype] = { mask, at: now };
  }
  setCached(snapshotKey(snapshot.orgId, snapshot.userId), { ...snapshot, verbs }, ttl);
}

/** Force this user's next request to rebuild, and drop the documents it admitted. */
export function invalidateSnapshotForUser(orgId: string, userId: string): void {
  evictCached(snapshotKey(orgId, userId));
  invalidateDocCacheForUser(userId);
}

export function invalidateSnapshotsForOrg(orgId: string): void {
  invalidateCache(`${AUTHZ_SNAPSHOT_PREFIX}${encodeURIComponent(orgId)}:`);
}

/**
 * A DocPerm edit changes the answer for everyone, so the verb entries go but the
 * identity part of each snapshot survives — re-reading company and moduleAccess
 * from Postgres per user would be the expensive half of a rebuild.
 */
export function invalidateVerbsForDoctypes(doctypes: Iterable<string>): void {
  const targets = new Set(doctypes);
  if (targets.size === 0) return;
  for (const key of keysWithPrefix(AUTHZ_SNAPSHOT_PREFIX)) {
    const snapshot = getCached<AuthSnapshot>(key);
    if (!snapshot) continue;
    let touched = false;
    const verbs = { ...snapshot.verbs };
    for (const doctype of targets) {
      if (verbs[doctype]) {
        delete verbs[doctype];
        touched = true;
      }
    }
    const ttl = snapshot.expiresAt - Date.now();
    if (touched && ttl > 0) setCached(key, { ...snapshot, verbs }, ttl);
  }
  for (const doctype of targets) invalidateDocCacheForDoctype(doctype);
}

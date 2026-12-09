import { LRUCache } from "lru-cache";
import {
  createERPNextClient,
  ErpTransientError,
  getCredentialsOrThrow,
  isTransientErpFailure,
  MissingErpnextCredentialsError,
} from "@/lib/erpnext/client-factory";
import { invalidateDocCacheForDoctype, invalidateDocCacheForUser } from "@/lib/erpnext/cache";

export type PermType = "read" | "write" | "create" | "delete" | "submit";

export type DoctypePermissions = {
  read: boolean;
  write: boolean;
  create: boolean;
  delete: boolean;
  submit: boolean;
};

const DENY_ALL: DoctypePermissions = {
  read: false,
  write: false,
  create: false,
  delete: false,
  submit: false,
};

const TTL_MS = 60 * 60 * 1000;
const cache = new LRUCache<string, DoctypePermissions>({ max: 500, ttl: TTL_MS });

/**
 * Kept module-local rather than pinned like cache.ts: this LRU is unpinned too,
 * and a guard that outlives the cache it writes to would hand callers a value
 * stored somewhere nothing reads. Worst case after a dev reload is one duplicate
 * fetch, never a stale read.
 */
const inFlight = new Map<string, Promise<DoctypePermissions>>();

function fetchPermissionsOnce(userId: string, doctype: string): Promise<DoctypePermissions> {
  const key = `${userId}:${doctype}`;
  const pending = inFlight.get(key);
  if (pending) return pending;

  // work is read only from microtasks below, by which point it is bound.
  const isStillMine = () => inFlight.get(key) === work;
  const work = fetchPerms(userId, doctype).then(
    (perms) => {
      // Only the build that still owns the key may cache; an invalidated build
      // would otherwise undo the invalidation for the next reader.
      if (isStillMine()) {
        inFlight.delete(key);
        cache.set(key, perms);
      }
      return perms;
    },
    (err) => {
      if (isStillMine()) inFlight.delete(key);
      throw err;
    }
  );

  inFlight.set(key, work);
  return work;
}

async function fetchPerms(userId: string, doctype: string): Promise<DoctypePermissions> {
  const credentials = await getCredentialsOrThrow(userId);
  return fetchPermsWithClient(createERPNextClient({ userId, credentials }), doctype);
}

/**
 * Exported so a caller already holding a client can probe through it. Reaching
 * for `getPermissions` instead decrypts the caller's credentials a second time
 * in the same request.
 */
export async function fetchPermsWithClient(
  client: ReturnType<typeof createERPNextClient>,
  doctype: string
): Promise<DoctypePermissions> {
  const check = async (perm: PermType) => {
    try {
      const result = await client.postMethodPath<{ has_permission?: boolean }>(
        "frappe.client.has_permission",
        { doctype, docname: "", perm_type: perm }
      );
      return Boolean(result?.has_permission);
    } catch (err) {
      if (isTransientErpFailure(err)) {
        throw new ErpTransientError(`has_permission(${doctype}, ${perm}) went unanswered`, err);
      }
      return false;
    }
  };

  const [read, write, create, del, submit] = await Promise.all([
    check("read"),
    check("write"),
    check("create"),
    check("delete"),
    check("submit"),
  ]);

  return { read, write, create, delete: del, submit };
}

export async function getPermissions(userId: string, doctype: string): Promise<DoctypePermissions> {
  const key = `${userId}:${doctype}`;
  const hit = cache.get(key);
  if (hit) return hit;
  try {
    return await fetchPermissionsOnce(userId, doctype);
  } catch (e) {
    if (e instanceof MissingErpnextCredentialsError) return DENY_ALL;
    throw e;
  }
}

export async function hasPermission(
  userId: string,
  doctype: string,
  permType: PermType
): Promise<boolean> {
  const perms = await getPermissions(userId, doctype);
  return perms[permType === "delete" ? "delete" : permType];
}

export function invalidatePermissions(userId: string, doctype?: string): void {
  // DocType names contain spaces, so "User" is a live prefix of "User Group":
  // match whole keys here, not prefixes, when a doctype is named.
  const matches = doctype
    ? (key: string) => key === `${userId}:${doctype}`
    : (key: string) => key.startsWith(`${userId}:`);
  for (const key of cache.keys()) {
    if (matches(key)) cache.delete(key);
  }
  for (const key of inFlight.keys()) {
    if (matches(key)) inFlight.delete(key);
  }
  // A cached document was admitted under the old permissions. Drop it together
  // with the permission entry, or the 10-minute doc TTL outlives the revocation.
  invalidateDocCacheForUser(userId);
}

/**
 * Publishing changes DocPerm rows for everyone at once, and a pre-publish probe cached DENY for a
 * whole hour, so every user's entry for that DocType has to go. Safe to split on ":" because
 * Frappe DocType names cannot contain one.
 */
export function invalidatePermissionsForDoctypes(doctypes: Iterable<string>): void {
  const targets = new Set(doctypes);
  if (targets.size === 0) return;
  const matches = (key: string) => {
    const sep = key.indexOf(":");
    return sep !== -1 && targets.has(key.slice(sep + 1));
  };
  for (const key of cache.keys()) {
    if (matches(key)) cache.delete(key);
  }
  for (const key of inFlight.keys()) {
    if (matches(key)) inFlight.delete(key);
  }
  for (const doctype of targets) invalidateDocCacheForDoctype(doctype);
}

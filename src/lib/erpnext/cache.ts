import { LRUCache } from "lru-cache";

type Entry = { value: unknown; expires: number; storedAt: number };
type CacheGlobal = {
  __erpnextCache?: LRUCache<string, Entry>;
  __erpnextInFlight?: Map<string, Promise<unknown>>;
};

// Next re-evaluates modules in dev, and an in-flight Promise left behind by the
// previous instance must still be visible to the new one - otherwise the same key
// gets a second concurrent build, which is what this Map exists to prevent. Both
// structures are pinned together: a Map surviving without its cache would let a
// stale build write to an LRU nobody reads.
const globalForCache = globalThis as CacheGlobal;

const cache =
  globalForCache.__erpnextCache ?? new LRUCache<string, Entry>({ max: 2000 });
const inFlight = globalForCache.__erpnextInFlight ?? new Map<string, Promise<unknown>>();

if (process.env.NODE_ENV !== "production") {
  globalForCache.__erpnextCache = cache;
  globalForCache.__erpnextInFlight = inFlight;
}

export function getCached<T>(key: string): T | null {
  const hit = cache.get(key);
  if (!hit) return null;
  if (Date.now() > hit.expires) {
    cache.delete(key);
    return null;
  }
  return hit.value as T;
}

export function setCached(key: string, value: unknown, ttlMs: number): void {
  const now = Date.now();
  cache.set(key, { value, expires: now + ttlMs, storedAt: now });
}

/**
 * Distinguishes "expired but still usable" from "gone". A caller that would rather
 * serve an aged answer than block is the whole point of the stale state.
 */
export type StaleRead<T> =
  | { state: "fresh"; value: T }
  | { state: "stale"; value: T }
  | { state: "miss"; value: null };

export function readWithStale<T>(key: string, freshMs: number): StaleRead<T> {
  const hit = cache.get(key);
  const now = Date.now();
  if (!hit) return { state: "miss", value: null };
  if (now > hit.expires) {
    cache.delete(key);
    return { state: "miss", value: null };
  }
  if (now - hit.storedAt < freshMs) return { state: "fresh", value: hit.value as T };
  return { state: "stale", value: hit.value as T };
}

/**
 * Document caches are keyed by the full authorization scope. A single
 * doc:<doctype>:<name> key served one user's authorized document to the next
 * user who passed the (doctype-level) guard; the principal must be part of the
 * key, or the entry must not be shared at all.
 */
export function docCacheKey(scope: {
  site: string;
  orgId: string;
  userId: string;
  doctype: string;
  name: string;
}): string {
  const enc = encodeURIComponent;
  return `doc:${enc(scope.site)}:${enc(scope.orgId)}:${enc(scope.userId)}:${enc(scope.doctype)}:${enc(scope.name)}`;
}

function matchesDocPrefix(key: string, prefix: string): boolean {
  return key.startsWith("doc:") && key.includes(prefix);
}

/** Drops every principal's cached copy of one document (write/delete/submit). */
export function invalidateDocCacheForDocument(doctype: string, name: string): void {
  const suffix = `:${encodeURIComponent(doctype)}:${encodeURIComponent(name)}`;
  for (const key of cache.keys()) {
    if (key.startsWith("doc:") && key.endsWith(suffix)) cache.delete(key);
  }
  for (const key of inFlight.keys()) {
    if (key.startsWith("doc:") && key.endsWith(suffix)) inFlight.delete(key);
  }
}

/** Drops one user's cached documents (role/permission change). */
export function invalidateDocCacheForUser(userId: string): void {
  const marker = `:${encodeURIComponent(userId)}:`;
  for (const key of cache.keys()) {
    if (matchesDocPrefix(key, marker)) cache.delete(key);
  }
  for (const key of inFlight.keys()) {
    if (matchesDocPrefix(key, marker)) inFlight.delete(key);
  }
}

/** Drops cached documents of one DocType for every principal (DocPerm edit). */
export function invalidateDocCacheForDoctype(doctype: string): void {
  const marker = `:${encodeURIComponent(doctype)}:`;
  for (const key of cache.keys()) {
    if (matchesDocPrefix(key, marker)) cache.delete(key);
  }
  for (const key of inFlight.keys()) {
    if (matchesDocPrefix(key, marker)) inFlight.delete(key);
  }
}

export function invalidateCache(prefix: string): void {
  for (const key of cache.keys()) {
    if (key.startsWith(prefix)) cache.delete(key);
  }
  for (const key of inFlight.keys()) {
    if (key.startsWith(prefix)) inFlight.delete(key);
  }
}

/**
 * Remove exactly one key from both stores. `invalidateCache` matches a prefix,
 * and an id like `user-1` is a prefix of `user-12` — revoking one principal must
 * not quietly revoke its neighbour.
 */
export function evictCached(key: string): void {
  cache.delete(key);
  inFlight.delete(key);
}

/**
 * Live keys under a namespace, for an entry that must be patched rather than
 * dropped — an authorization snapshot keeps its identity rows when only its
 * verb answers go stale.
 */
export function keysWithPrefix(prefix: string): string[] {
  const keys: string[] = [];
  for (const key of cache.keys()) {
    if (key.startsWith(prefix)) keys.push(key);
  }
  return keys;
}

/** Key namespaces where the DocType is the trailing segment. */
const DOCTYPE_PREFIXES = ["meta:", "meta-v2:", "meta-child-tables:", "meta-links:"];
/** Per-user keys where the DocType sits in the middle, so a prefix match cannot reach them. */
const DOCTYPE_SEGMENT_NAMESPACES = ["form-field-options:", "form-select-list:"];

function doctypeKeyMatches(key: string, names: Set<string>): boolean {
  if (key.startsWith("doc:")) {
    // doc:<site>:<org>:<user>:<doctype>:<name>; older entries were doc:<doctype>:<name>.
    const segments = key.slice("doc:".length).split(":");
    const raw = segments.length >= 5 ? segments[3] : segments[0];
    return raw !== undefined && names.has(decodeURIComponent(raw));
  }
  const prefix = DOCTYPE_PREFIXES.find((p) => key.startsWith(p));
  if (prefix) return names.has(key.slice(prefix.length).split(":")[0]);
  if (!DOCTYPE_SEGMENT_NAMESPACES.some((ns) => key.startsWith(ns))) return false;
  return key.split(":").some((segment) => names.has(segment));
}

/**
 * Drops every cached artefact derived from a DocType's schema. DocTypes never contain ":",
 * so comparing whole segments is safe and cannot collide (e.g. "Customer" vs "Customer Group").
 */
export function invalidateDoctypeCaches(doctypes: Iterable<string>): void {
  const names = new Set(doctypes);
  if (names.size === 0) return;

  for (const key of cache.keys()) {
    if (doctypeKeyMatches(key, names)) cache.delete(key);
  }
  for (const key of inFlight.keys()) {
    if (doctypeKeyMatches(key, names)) inFlight.delete(key);
  }
}

/**
 * Read-through cache with an in-flight guard: concurrent misses for one key run
 * `fetcher` once instead of once per caller.
 *
 * Deleting the entry on invalidation is not enough on its own. A build that was
 * already running when the key got invalidated still resolves, and if it were
 * allowed to cache its result the invalidation would be undone for the next
 * reader. The identity check makes a superseded build a no-op: it returns its
 * value to whoever is already awaiting it, then discards it.
 */
export function withInFlight<T>(
  key: string,
  ttlMs: number,
  fetcher: () => Promise<T>
): Promise<T> {
  const hit = getCached<T>(key);
  if (hit !== null) return Promise.resolve(hit);
  return refreshInFlight(key, ttlMs, fetcher);
}

/**
 * The same guard without the cache read: for replacing an entry the caller is
 * already holding a stale copy of. Going through withInFlight here would find
 * that stale entry and quietly skip the rebuild.
 */
export function refreshInFlight<T>(
  key: string,
  ttlMs: number,
  fetcher: () => Promise<T>
): Promise<T> {
  const pending = inFlight.get(key);
  if (pending) return pending as Promise<T>;

  // work is read only from microtasks below, by which point it is bound.
  const isStillMine = () => inFlight.get(key) === work;
  const work = fetcher().then(
    (value) => {
      if (isStillMine()) {
        inFlight.delete(key);
        setCached(key, value, ttlMs);
      }
      return value;
    },
    (err) => {
      // A failed build must not poison the guard, but only if nobody replaced it.
      if (isStillMine()) inFlight.delete(key);
      throw err;
    }
  );

  inFlight.set(key, work);
  return work;
}

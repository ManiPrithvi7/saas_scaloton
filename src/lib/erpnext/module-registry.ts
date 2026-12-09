import type { Session } from "next-auth";
import { createHash } from "node:crypto";
import {
  getCredentialsOrThrow,
  getERPNextClientForSession,
  MissingErpnextCredentialsError,
} from "@/lib/erpnext/client";
import { readWithStale, refreshInFlight, withInFlight } from "@/lib/erpnext/cache";
import { SecretDecryptError } from "@/lib/users/crypto";
import { mergeCustomModulesIntoRegistry } from "@/lib/erpnext/merge-custom-registry";
import { listPublishedCustomModules } from "@/lib/modules/custom-modules";
import { filterRegistryByAccess, parseModuleAccess } from "@/lib/team/module-access";
import { getTeamMemberByUserId } from "@/lib/team/members";
import { isPostgresStoreEnabled } from "@/lib/users/db";
import {
  CORE_DOC_ROUTES,
  EXCLUDED_MODULES,
  EXCLUDED_REGISTRY_DOCTYPES,
  LOOKUP_HELPERS,
  LOOKUP_HELPER_SET,
  MODULE_HUB_META,
  getCoreDocRoute,
  MODULE_HUBS,
} from "@/lib/erpnext/core-doc-routes";
import { assignSlug, moduleToSlug, shortHash } from "@/lib/erpnext/slugs";

/** How long a registry is answered without touching the ERP at all. */
const REGISTRY_FRESH_MS = 15 * 60 * 1000;
/**
 * How long an aged registry may still be served while it is rebuilt behind the
 * response. This is also the window in which a revoked doctype stays visible, so
 * it is a backstop, not the invalidation mechanism: publishing and DocPerm
 * changes go through invalidateCache("modules:") and stay immediate.
 */
const REGISTRY_STALE_MS = 60 * 60 * 1000;
const PERMISSION_CHECK_CONCURRENCY = 16;

export type RegistryDoctype = {
  name: string;
  label: string;
  slug: string;
};

export type RegistryModule = {
  name: string;
  label: string;
  slug: string;
  doctypes: RegistryDoctype[];
  icon?: string;
  color?: string;
  isCustom?: boolean;
};

export type ModuleRegistry = {
  modules: RegistryModule[];
  uncategorized: RegistryDoctype[];
  lookupHelpers: RegistryDoctype[];
  allDoctypeNames: string[];
  generatedAt: string;
  /**
   * Built from the seed list because ERP could not be asked, not because the
   * caller has few permissions. Absence of the flag means "this is the real set".
   */
  degraded?: boolean;
};

type DocTypeRow = {
  name: string;
  module?: string;
  description?: string;
};

/**
 * NOT a tenant key. buildRegistryFromErp filters DocTypes by the caller's own
 * has_permission results, so `modules:${orgId}` alone would serve whichever
 * credential built it first to every other identity in the org - a permission
 * bypass, not a cache win.
 *
 * sha1(apiKey) is correct today because the credential fully determines ERP-side
 * visibility. Once users hold their own keys the right replacement is
 * `orgId + sha1(sorted(erpnextRoles))` (already local - store.ts returns them),
 * which stays collapsed for identically-privileged users without crossing role
 * sets. Do not "fix" the current cardinality by widening to tenant scope.
 *
 * shortHash() from slugs.ts is a 4-character slug helper, not a digest.
 */
export function registryCacheKey(orgId: string, apiKey: string): string {
  return `modules:${orgId}:${createHash("sha1").update(apiKey).digest("hex")}`;
}

function createModuleMap(): Map<string, RegistryModule> {
  const moduleMap = new Map<string, RegistryModule>();
  for (const hub of MODULE_HUBS) {
    moduleMap.set(hub.slug, {
      name: hub.label,
      label: hub.label,
      slug: hub.slug,
      doctypes: [],
    });
  }
  return moduleMap;
}

function buildLookupHelpers(): RegistryDoctype[] {
  return LOOKUP_HELPERS.map((name) => ({
    name,
    label: name,
    slug: name.toLowerCase().replace(/\s+/g, "-"),
  }));
}

function isKnownModuleSlug(slug: string): boolean {
  return MODULE_HUBS.some((h) => h.slug === slug);
}

function assembleRegistry(
  rows: DocTypeRow[],
  canRead: (doctype: string) => boolean
): ModuleRegistry {
  const slugUsed = new Set<string>();
  const moduleMap = createModuleMap();
  const uncategorized: RegistryDoctype[] = [];
  const allDoctypeNames: string[] = [];

  const filtered = rows.filter(
    (row) => row.name && !EXCLUDED_REGISTRY_DOCTYPES.has(row.name)
  );

  for (const row of filtered) {
    const doctype = row.name;
    if (!canRead(doctype)) continue;

    allDoctypeNames.push(doctype);

    const core = getCoreDocRoute(doctype);
    const slug = assignSlug(doctype, slugUsed, core?.doctypeSlug);
    const entry: RegistryDoctype = { name: doctype, label: doctype, slug };

    if (core) {
      const mod = moduleMap.get(core.moduleSlug);
      if (mod) {
        mod.doctypes.push(entry);
        continue;
      }
    }

    const rawModule = (row.module ?? "").trim();

    // No module set -> "Other" bucket.
    if (!rawModule) {
      uncategorized.push(entry);
      continue;
    }

    let moduleSlug = moduleToSlug(rawModule);

    // Known core hub: append to its fixed hub.
    if (isKnownModuleSlug(moduleSlug)) {
      const mod = moduleMap.get(moduleSlug)!;
      if (!mod.doctypes.some((d) => d.name === doctype)) {
        mod.doctypes.push(entry);
      }
      continue;
    }

    // Frappe framework / system module: keep readable (allDoctypeNames) but
    // never surface as a nav hub.
    if (EXCLUDED_MODULES.has(rawModule)) {
      continue;
    }

    // "other" is reserved for the synthetic bucket hub; never let a real
    // module hijack it.
    if (moduleSlug === "other") {
      moduleSlug = `other-${shortHash(rawModule)}`;
    }

    // Discovered business module: get-or-create a dynamic hub.
    let mod = moduleMap.get(moduleSlug);
    if (!mod) {
      const meta = MODULE_HUB_META[rawModule];
      mod = {
        name: rawModule,
        label: meta?.label ?? rawModule,
        slug: moduleSlug,
        doctypes: [],
        icon: meta?.icon,
        isCustom: false,
      };
      moduleMap.set(moduleSlug, mod);
    }
    if (!mod.doctypes.some((d) => d.name === doctype)) {
      mod.doctypes.push(entry);
    }
  }

  for (const helper of LOOKUP_HELPERS) {
    if (!allDoctypeNames.includes(helper)) allDoctypeNames.push(helper);
  }

  return {
    modules: [...moduleMap.values()].filter((m) => m.doctypes.length > 0),
    uncategorized,
    lookupHelpers: buildLookupHelpers(),
    allDoctypeNames,
    generatedAt: new Date().toISOString(),
  };
}

function buildSeedRegistry(): ModuleRegistry {
  const slugUsed = new Set<string>();
  const moduleMap = createModuleMap();
  const allDoctypeNames: string[] = [];

  for (const route of CORE_DOC_ROUTES) {
    const slug = assignSlug(route.doctype, slugUsed, route.doctypeSlug);
    const mod = moduleMap.get(route.moduleSlug)!;
    mod.doctypes.push({
      name: route.doctype,
      label: route.listTitle.replace(/s$/, "") || route.doctype,
      slug,
    });
    allDoctypeNames.push(route.doctype);
  }

  return {
    modules: [...moduleMap.values()].filter((m) => m.doctypes.length > 0),
    uncategorized: [],
    lookupHelpers: buildLookupHelpers(),
    allDoctypeNames: [...allDoctypeNames, ...LOOKUP_HELPERS],
    generatedAt: new Date().toISOString(),
  };
}

async function buildRegistryFromErp(session: Session): Promise<ModuleRegistry> {
  const client = await getERPNextClientForSession(session);
  const { data: rows } = await client.list<DocTypeRow>("DocType", {
    filters: [
      ["istable", "=", 0],
      ["issingle", "=", 0],
      ["module", "is", "set"],
    ],
    fields: ["name", "module", "description"],
    limit_page_length: 500,
  });

  const candidates = rows
    .map((row) => row.name)
    .filter((name) => name && !EXCLUDED_REGISTRY_DOCTYPES.has(name));

  // One has_permission round-trip per DocType; hundreds of sequential calls
  // stall the first page load, so fan them out with a bounded pool.
  const readable = new Set<string>();
  let cursor = 0;
  await Promise.all(
    Array.from({ length: Math.min(PERMISSION_CHECK_CONCURRENCY, candidates.length) }, async () => {
      while (cursor < candidates.length) {
        const doctype = candidates[cursor++];
        if (await client.hasPermission(doctype, "", "read")) readable.add(doctype);
      }
    })
  );

  return assembleRegistry(rows, (doctype) => readable.has(doctype));
}

import { orgIdFromSession } from "@/lib/settings/org-context";

async function enrichRegistryWithCustomModules(
  session: Session,
  registry: ModuleRegistry
): Promise<ModuleRegistry> {
  if (!isPostgresStoreEnabled()) return registry;
  try {
    const customModules = await listPublishedCustomModules(orgIdFromSession(session) ?? "org_default");
    return mergeCustomModulesIntoRegistry(registry, customModules);
  } catch {
    return registry;
  }
}

/**
 * Resolves the identity the registry is built as. Missing or unreadable
 * credentials propagate: a registry built as someone else is exactly the
 * isolation defect this key exists to prevent.
 */
async function registryCredentialId(session: Session): Promise<string> {
  const userId = session.user?.id ?? "anonymous";
  const { apiKey } = await getCredentialsOrThrow(userId);
  return apiKey;
}

const warnedAt = { degraded: 0, refresh: 0 };

/**
 * A seed sidebar looks exactly like a small permission set, so the fact that it
 * was invented has to be said out loud. Rate-limited because the seed is
 * deliberately not cached: every request during an outage takes this path, and an
 * outage is precisely when the logs must stay readable.
 */
function warnThrottled(slot: keyof typeof warnedAt, message: string, err: unknown): void {
  const now = Date.now();
  if (now - warnedAt[slot] < 60_000) return;
  warnedAt[slot] = now;
  console.warn(message, err);
}

async function buildRegistryFromSession(session: Session): Promise<ModuleRegistry> {
  const base = await buildRegistryFromErp(session);
  return enrichRegistryWithCustomModules(session, base);
}

export async function getModuleRegistryForSession(session: Session): Promise<ModuleRegistry> {
  const orgId = orgIdFromSession(session) ?? "org_default";
  const cacheKey = registryCacheKey(orgId, await registryCredentialId(session));

  let registry: ModuleRegistry;
  const read = readWithStale<ModuleRegistry>(cacheKey, REGISTRY_FRESH_MS);

  if (read.state === "fresh") {
    registry = read.value;
  } else if (read.state === "stale") {
    // The build is ~392 has_permission round-trips. Once an entry exists, no
    // caller waits for a replacement: the aged one answers and the refresh runs
    // behind the response, deduped by the same in-flight guard.
    void refreshInFlight(cacheKey, REGISTRY_STALE_MS, () => buildRegistryFromSession(session)).catch(
      (err) => warnThrottled("refresh", "[registry] rebuild failed; serving the aged registry", err)
    );
    registry = read.value;
  } else {
    try {
      registry = await withInFlight(cacheKey, REGISTRY_STALE_MS, () =>
        buildRegistryFromSession(session)
      );
    } catch (err) {
      // A credential failure is not an outage, and the seed list would be an
      // invented answer to "what may this user read". Fail the request instead.
      if (err instanceof MissingErpnextCredentialsError || err instanceof SecretDecryptError) {
        throw err;
      }
      // Uncached on purpose. Caching it pins a 5-hub sidebar for the whole TTL
      // after the outage ends, which is the bug this path existed to cause.
      warnThrottled(
        "degraded",
        "[registry] serving the seed module list; ERP permissions were unavailable",
        err
      );
      registry = await enrichRegistryWithCustomModules(session, buildSeedRegistry());
      registry = { ...registry, degraded: true };
    }
  }

  if (isPostgresStoreEnabled() && session.user?.id) {
    const member = await getTeamMemberByUserId(session.user.id, orgId);
    return filterRegistryByAccess(registry, parseModuleAccess(member?.moduleAccess));
  }

  return registry;
}

/**
 * The two failures that mean "this caller has no ERP identity to build as", as
 * opposed to "the ERP could not be asked". Only the first is a state a page can
 * render; treating the second the same way is how an outage becomes a sidebar
 * that looks like a permission set.
 */
export function isErpIdentityError(err: unknown): boolean {
  return err instanceof MissingErpnextCredentialsError || err instanceof SecretDecryptError;
}

/**
 * Page-rendering variant. A caller with no ERP identity at all — never issued, or
 * stored under a key that no longer opens — has nothing the registry could
 * truthfully list, and that is a state the shell can show rather than a server
 * error. Every other cause still throws: the seed list would be an invented
 * answer to "what may this user read", and a page that quietly renders nothing
 * during an outage reads to the user as "you have no permissions".
 */
export async function getModuleRegistryForPage(session: Session): Promise<ModuleRegistry | null> {
  try {
    return await getModuleRegistryForSession(session);
  } catch (err) {
    if (isErpIdentityError(err)) return null;
    throw err;
  }
}

/**
 * Nothing was discovered because nothing may be asked. Deliberately not marked
 * `degraded`: that flag means "ERP could not be reached, the seed stands in",
 * and this is the case where the ERP was never reachable *as this user*.
 */
export function emptyRegistry(): ModuleRegistry {
  return {
    modules: [],
    uncategorized: [],
    lookupHelpers: [],
    allDoctypeNames: [],
    generatedAt: new Date().toISOString(),
  };
}

export function findDoctypeInRegistry(
  registry: ModuleRegistry,
  moduleSlug: string,
  doctypeSlug: string
): RegistryDoctype | undefined {
  const mod = registry.modules.find((m) => m.slug === moduleSlug);
  if (mod) {
    const hit = mod.doctypes.find((d) => d.slug === doctypeSlug);
    if (hit) return hit;
  }
  return registry.uncategorized.find((d) => d.slug === doctypeSlug);
}

export function isDoctypePermitted(registry: ModuleRegistry, doctype: string): boolean {
  if (LOOKUP_HELPER_SET.has(doctype)) return true;
  return registry.allDoctypeNames.includes(doctype);
}

/** Exported for unit tests */
export function buildRegistryFromRows(
  rows: DocTypeRow[],
  permissions: Record<string, boolean>
): ModuleRegistry {
  return assembleRegistry(rows, (doctype) => Boolean(permissions[doctype]));
}

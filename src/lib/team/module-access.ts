import { LOOKUP_HELPERS, OTHER_HUB_SLUG } from "@/lib/erpnext/core-doc-routes";
import type { ModuleHub } from "@/lib/erpnext/module-hubs";
import type { ModuleRegistry } from "@/lib/erpnext/module-registry";

export type ModuleAccessList = string[] | null | undefined;

export function parseModuleAccess(raw: unknown): string[] | null {
  if (raw === null || raw === undefined) return null;
  if (!Array.isArray(raw)) return null;
  return raw.filter((x): x is string => typeof x === "string");
}

export function filterRegistryByAccess(
  registry: ModuleRegistry,
  moduleAccess: ModuleAccessList
): ModuleRegistry {
  const access = parseModuleAccess(moduleAccess);
  if (!access || access.length === 0) return registry;

  const allowed = new Set(access);
  const modules = registry.modules.filter((m) => allowed.has(m.slug));
  // "Other" is a synthetic hub keyed by OTHER_HUB_SLUG, so its bucket only
  // survives when that slug is explicitly allowed.
  const uncategorized = allowed.has(OTHER_HUB_SLUG) ? registry.uncategorized : [];

  // allDoctypeNames is what isDoctypePermitted reads, and it deliberately
  // includes framework-module doctypes that were never given a hub, so
  // filtering modules alone leaves the restriction cosmetic. Rebuild it from
  // what actually survived; the helpers stay because isDoctypePermitted
  // permits them unconditionally.
  const visible = new Set<string>(LOOKUP_HELPERS);
  for (const mod of modules) {
    for (const dt of mod.doctypes) visible.add(dt.name);
  }
  for (const dt of uncategorized) visible.add(dt.name);

  return {
    ...registry,
    modules,
    uncategorized,
    allDoctypeNames: registry.allDoctypeNames.filter((name) => visible.has(name)),
  };
}

export function filterHubsByAccess(hubs: ModuleHub[], moduleAccess: ModuleAccessList): ModuleHub[] {
  const access = parseModuleAccess(moduleAccess);
  if (!access || access.length === 0) return hubs;
  const allowed = new Set(access);
  return hubs.filter((h) => allowed.has(h.slug));
}

export function assertModuleAccess(
  moduleAccess: ModuleAccessList,
  moduleSlug: string
): void {
  const access = parseModuleAccess(moduleAccess);
  if (!access || access.length === 0) return;
  if (!access.includes(moduleSlug)) {
    throw new ModuleAccessDeniedError(moduleSlug);
  }
}

export class ModuleAccessDeniedError extends Error {
  readonly status = 404;

  constructor(moduleSlug: string) {
    super(`Module access denied: ${moduleSlug}`);
    this.name = "ModuleAccessDeniedError";
  }
}

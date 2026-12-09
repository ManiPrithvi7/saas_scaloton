import { CORE_DOC_ROUTES, OTHER_HUB_SLUG } from "@/lib/erpnext/core-doc-routes";
import type { ModuleRegistry, RegistryDoctype } from "@/lib/erpnext/module-registry";

function coreDoctypesForModule(moduleSlug: string): RegistryDoctype[] {
  return CORE_DOC_ROUTES.filter((r) => r.moduleSlug === moduleSlug).map((r) => ({
    name: r.doctype,
    label: r.listTitle.replace(/s$/, "") || r.doctype,
    slug: r.doctypeSlug,
  }));
}

/**
 * DocTypes for a module hub: always includes core business routes, plus any
 * extra permitted DocTypes from the ERPNext registry (e.g. Appointment in CRM).
 */
export function getDoctypesForModuleHub(
  registry: ModuleRegistry,
  moduleSlug: string
): RegistryDoctype[] {
  if (moduleSlug === OTHER_HUB_SLUG) {
    return registry.uncategorized;
  }

  const core = coreDoctypesForModule(moduleSlug);
  const fromRegistry = registry.modules.find((m) => m.slug === moduleSlug)?.doctypes ?? [];

  const seen = new Set<string>();
  const merged: RegistryDoctype[] = [];
  for (const dt of [...core, ...fromRegistry]) {
    if (seen.has(dt.name)) continue;
    seen.add(dt.name);
    merged.push(dt);
  }
  return merged;
}

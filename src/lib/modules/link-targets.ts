import { CORE_DOC_ROUTES } from "@/lib/erpnext/core-doc-routes";
import { erpnextNamespacedSlug } from "@/lib/organizations/org";
import type { ModuleRegistry } from "@/lib/erpnext/module-registry";
import type { CustomModuleWithDoctypes } from "@/lib/modules/custom-modules";

export type LinkTargetOption = {
  /** ERPNext DocType name stored in field.options */
  value: string;
  label: string;
  group: string;
};

const SETUP_GROUP = "Setup";
const OTHER_GROUP = "Other";

/**
 * DocTypes that can be referenced by Link fields in the custom module builder.
 *
 * Sourced from the permission-filtered module registry rather than a fixed
 * allowlist, so a field can reference a master owned by any other module —
 * e.g. an Accounts doctype linking to Sales' Customer. The same registry backs
 * the runtime link-search guard, so every target offered here also resolves on
 * the record form.
 */
export function buildLinkTargetOptions(params: {
  orgSlug: string;
  registry: ModuleRegistry;
  /** Module being edited; its unpublished doctypes are not in the registry yet. */
  localModule?: Pick<CustomModuleWithDoctypes, "name" | "doctypes">;
  /** Exclude the DocType currently being edited (avoid self-link in builder). */
  excludeLocalSlug?: string;
  excludeErpnextDoctype?: string | null;
}): LinkTargetOption[] {
  const { orgSlug, registry, localModule, excludeLocalSlug, excludeErpnextDoctype } = params;
  const seen = new Set<string>();
  const options: LinkTargetOption[] = [];

  const push = (value: string, label: string, group: string) => {
    const v = value.trim();
    if (!v || seen.has(v)) return;
    if (excludeErpnextDoctype && v === excludeErpnextDoctype) return;
    seen.add(v);
    options.push({ value: v, label: label.trim() || v, group });
  };

  // Canonical business masters first: a sparse or partially-synced ERP site
  // must not lose Customer/Item/Supplier from the picker.
  for (const route of CORE_DOC_ROUTES) {
    push(route.doctype, route.listTitle.replace(/s$/, "") || route.doctype, route.moduleLabel);
  }

  for (const mod of registry.modules) {
    for (const dt of mod.doctypes) push(dt.name, dt.label, mod.label);
  }

  for (const dt of registry.lookupHelpers) push(dt.name, dt.label, SETUP_GROUP);
  for (const dt of registry.uncategorized) push(dt.name, dt.label, OTHER_GROUP);

  // Readable but deliberately kept out of the nav (framework modules) — still
  // valid link targets, so don't hide them from the builder.
  for (const name of registry.allDoctypeNames) push(name, name, OTHER_GROUP);

  if (localModule) {
    for (const dt of localModule.doctypes) {
      if (!dt.isActive) continue;
      if (excludeLocalSlug && dt.slug === excludeLocalSlug) continue;
      push(dt.erpnextDoctype ?? erpnextNamespacedSlug(orgSlug, dt.slug), dt.name, localModule.name);
    }
  }

  return options.sort((a, b) => {
    const gc = a.group.localeCompare(b.group);
    return gc !== 0 ? gc : a.label.localeCompare(b.label);
  });
}

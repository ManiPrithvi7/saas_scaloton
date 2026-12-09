import {
  CORE_MODULE_SLUGS,
  MODULE_HUBS,
  MODULE_HUB_META,
  OTHER_HUB_SLUG,
} from "@/lib/erpnext/core-doc-routes";
import type { ModuleRegistry } from "@/lib/erpnext/module-registry";
import { applyModuleConfigToHubs, listModuleConfig } from "@/lib/modules/module-config";

export type ModuleHub = {
  slug: string;
  label: string;
  subtitle?: string;
  icon?: string;
  color?: string;
  isCustom?: boolean;
  isVisible?: boolean;
  order?: number;
};

export function getCoreModuleHubs(): ModuleHub[] {
  return MODULE_HUBS.map((h) => ({ ...h, isCustom: false }));
}

/**
 * All non-core hubs: auto-discovered ERPNext modules + published Postgres
 * custom modules + a synthetic "Other" bucket for uncategorized DocTypes.
 * The "Custom" badge is driven strictly by each module's own `isCustom` flag,
 * so discovered ERP modules (HRMS, Manufacturing, ...) are never badged custom.
 */
export function getNonCoreModuleHubs(registry: ModuleRegistry): ModuleHub[] {
  const hubs: ModuleHub[] = registry.modules
    .filter((m) => !CORE_MODULE_SLUGS.has(m.slug))
    .map((m) => {
      const meta = MODULE_HUB_META[m.name];
      return {
        slug: m.slug,
        label: m.label,
        subtitle: meta?.subtitle,
        isCustom: m.isCustom === true,
        icon: m.icon ?? meta?.icon,
        color: m.color,
      };
    });

  if (registry.uncategorized.length > 0) {
    hubs.push({
      slug: OTHER_HUB_SLUG,
      label: "Other",
      subtitle: "DocTypes without a dedicated module.",
      isCustom: false,
    });
  }

  return hubs;
}

export function getAllModuleHubs(registry: ModuleRegistry): ModuleHub[] {
  return [...getCoreModuleHubs(), ...getNonCoreModuleHubs(registry)];
}

export function findModuleHub(registry: ModuleRegistry, slug: string): ModuleHub | undefined {
  return getAllModuleHubs(registry).find((h) => h.slug === slug);
}

export async function getAllModuleHubsForTenant(
  registry: ModuleRegistry,
  orgId: string
): Promise<ModuleHub[]> {
  const core = getCoreModuleHubs();
  const configs = await listModuleConfig(orgId);
  const mergedCore = applyModuleConfigToHubs(core, configs);
  const nonCore = applyModuleConfigToHubs(getNonCoreModuleHubs(registry), configs);
  return [...mergedCore, ...nonCore].sort((a, b) => (a.order ?? 0) - (b.order ?? 0));
}

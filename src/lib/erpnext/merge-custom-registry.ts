import type { CustomModuleWithDoctypes } from "@/lib/modules/custom-modules";
import { MODULE_HUBS } from "@/lib/erpnext/core-doc-routes";
import type { ModuleRegistry, RegistryModule } from "@/lib/erpnext/module-registry";

const CORE_SLUGS = new Set<string>(MODULE_HUBS.map((h) => h.slug));

export function mergeCustomModulesIntoRegistry(
  registry: ModuleRegistry,
  customModules: CustomModuleWithDoctypes[]
): ModuleRegistry {
  if (customModules.length === 0) return registry;

  const modules = [...registry.modules];
  const allDoctypeNames = new Set(registry.allDoctypeNames);

  for (const cm of customModules) {
    if (!cm.isActive || !cm.publishedAt) continue;

    const doctypes = cm.doctypes
      .filter((dt) => dt.isActive && dt.erpnextDoctype)
      .map((dt) => ({
        name: dt.erpnextDoctype!,
        label: dt.name,
        slug: dt.slug,
      }));

    if (doctypes.length === 0) continue;

    for (const dt of doctypes) {
      allDoctypeNames.add(dt.name);
    }

    const existingIdx = modules.findIndex((m) => m.slug === cm.slug);
    const entry: RegistryModule = {
      name: cm.name,
      label: cm.name,
      slug: cm.slug,
      doctypes,
      icon: cm.icon ?? undefined,
      color: cm.color ?? undefined,
      isCustom: !CORE_SLUGS.has(cm.slug),
    };

    if (existingIdx >= 0 && !CORE_SLUGS.has(cm.slug)) {
      const existing = modules[existingIdx];
      const seen = new Set(existing.doctypes.map((d) => d.name));
      modules[existingIdx] = {
        ...existing,
        ...entry,
        doctypes: [
          ...existing.doctypes,
          ...doctypes.filter((d) => !seen.has(d.name)),
        ],
        isCustom: true,
      };
    } else if (!CORE_SLUGS.has(cm.slug)) {
      modules.push(entry);
    }
  }

  return {
    ...registry,
    modules,
    allDoctypeNames: [...allDoctypeNames],
  };
}

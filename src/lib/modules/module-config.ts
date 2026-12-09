import { CORE_MODULE_SLUGS, MODULE_HUBS } from "@/lib/erpnext/core-doc-routes";
import type { ModuleHub } from "@/lib/erpnext/module-hubs";
import { Prisma } from "@prisma/client";
import { isPostgresStoreEnabled, prisma } from "@/lib/users/db";

export type ModuleConfigRecord = {
  id: string;
  orgId: string;
  moduleSlug: string;
  label: string | null;
  subtitle: string | null;
  isVisible: boolean;
  order: number;
  icon: string | null;
  color: string | null;
  defaultListFields: unknown;
  hiddenFormFields: unknown;
};

export type ModuleConfigPatch = Partial<
  Pick<
    ModuleConfigRecord,
    "label" | "subtitle" | "isVisible" | "order" | "icon" | "color" | "defaultListFields" | "hiddenFormFields"
  >
>;

export type ModuleSettingsRow = {
  slug: string;
  defaultLabel: string;
  defaultSubtitle?: string;
  defaultOrder: number;
  isCore: boolean;
  isCustom: boolean;
  config: ModuleConfigRecord | null;
};

function jsonOptional(value: unknown) {
  if (value === undefined) return undefined;
  if (value === null) return Prisma.DbNull;
  return value;
}

function toRecord(row: {
  id: string;
  orgId: string;
  moduleSlug: string;
  label: string | null;
  subtitle: string | null;
  isVisible: boolean;
  order: number;
  icon: string | null;
  color: string | null;
  defaultListFields: unknown;
  hiddenFormFields: unknown;
}): ModuleConfigRecord {
  return row;
}

export async function listModuleConfig(orgId: string): Promise<ModuleConfigRecord[]> {
  if (!isPostgresStoreEnabled()) return [];
  const rows = await prisma.moduleConfig.findMany({ where: { orgId } });
  return rows.map(toRecord);
}

export async function getModuleConfig(
  orgId: string,
  moduleSlug: string
): Promise<ModuleConfigRecord | null> {
  if (!isPostgresStoreEnabled()) return null;
  const row = await prisma.moduleConfig.findUnique({
    where: { orgId_moduleSlug: { orgId, moduleSlug } },
  });
  return row ? toRecord(row) : null;
}

export async function upsertModuleConfig(
  orgId: string,
  moduleSlug: string,
  patch: ModuleConfigPatch
): Promise<ModuleConfigRecord> {
  if (!isPostgresStoreEnabled()) {
    throw new Error("DATABASE_URL required for module settings");
  }

  if (!moduleSlug.trim()) {
    throw new Error("Module slug is required");
  }

  const row = await prisma.moduleConfig.upsert({
    where: { orgId_moduleSlug: { orgId, moduleSlug } },
    create: {
      orgId,
      moduleSlug,
      label: patch.label ?? null,
      subtitle: patch.subtitle ?? null,
      isVisible: patch.isVisible ?? true,
      order: patch.order ?? 0,
      icon: patch.icon ?? null,
      color: patch.color ?? null,
      defaultListFields: jsonOptional(patch.defaultListFields),
      hiddenFormFields: jsonOptional(patch.hiddenFormFields),
    },
    update: {
      ...(patch.label !== undefined ? { label: patch.label } : {}),
      ...(patch.subtitle !== undefined ? { subtitle: patch.subtitle } : {}),
      ...(patch.isVisible !== undefined ? { isVisible: patch.isVisible } : {}),
      ...(patch.order !== undefined ? { order: patch.order } : {}),
      ...(patch.icon !== undefined ? { icon: patch.icon } : {}),
      ...(patch.color !== undefined ? { color: patch.color } : {}),
      ...(patch.defaultListFields !== undefined
        ? { defaultListFields: jsonOptional(patch.defaultListFields) }
        : {}),
      ...(patch.hiddenFormFields !== undefined
        ? { hiddenFormFields: jsonOptional(patch.hiddenFormFields) }
        : {}),
    },
  });
  return toRecord(row);
}

export function applyModuleConfigToHubs(
  hubs: ModuleHub[],
  configs: ModuleConfigRecord[]
): ModuleHub[] {
  const configMap = new Map(configs.map((c) => [c.moduleSlug, c]));

  return hubs
    .map((hub, index) => {
      const c = configMap.get(hub.slug);
      if (!c) return { ...hub, order: index };
      return {
        ...hub,
        label: c.label ?? hub.label,
        subtitle: c.subtitle ?? hub.subtitle,
        icon: c.icon ?? hub.icon,
        color: c.color ?? hub.color,
        isVisible: c.isVisible,
        order: c.order,
      };
    })
    .filter((h) => h.isVisible !== false)
    .sort((a, b) => (a.order ?? 0) - (b.order ?? 0));
}

/**
 * Build settings rows for the modules admin grid. Pass the live tenant hub list
 * (core + discovered + custom) to surface every module; falls back to the core
 * hubs only. Config rows for modules no longer present in `hubs` are simply not
 * returned, so uninstalled modules fade out gracefully instead of crashing.
 */
export async function listModuleSettingsRows(
  orgId: string,
  hubs?: ModuleHub[]
): Promise<ModuleSettingsRow[]> {
  const configs = await listModuleConfig(orgId);
  const configMap = new Map(configs.map((c) => [c.moduleSlug, c]));

  const source: ModuleHub[] =
    hubs && hubs.length > 0
      ? hubs
      : MODULE_HUBS.map((h) => ({
          slug: h.slug,
          label: h.label,
          subtitle: h.subtitle,
          isCustom: false,
        }));

  return source.map((hub, index) => ({
    slug: hub.slug,
    defaultLabel: hub.label,
    defaultSubtitle: hub.subtitle,
    defaultOrder: index,
    isCore: CORE_MODULE_SLUGS.has(hub.slug),
    isCustom: hub.isCustom === true,
    config: configMap.get(hub.slug) ?? null,
  }));
}

export function parseStringArrayField(raw: unknown): string[] | null {
  if (raw === null || raw === undefined) return null;
  if (!Array.isArray(raw)) return null;
  return raw.filter((x): x is string => typeof x === "string");
}

export async function deleteModuleConfig(orgId: string, moduleSlug: string): Promise<boolean> {
  if (!isPostgresStoreEnabled()) return false;
  try {
    await prisma.moduleConfig.delete({
      where: { orgId_moduleSlug: { orgId, moduleSlug } },
    });
    return true;
  } catch {
    return false;
  }
}

import type { Session } from "next-auth";
import { CORE_MODULE_SLUGS } from "@/lib/erpnext/core-doc-routes";
import { findModuleHub, getAllModuleHubs, type ModuleHub } from "@/lib/erpnext/module-hubs";
import { getDoctypesForModuleHub } from "@/lib/erpnext/module-nav";
import { getModuleRegistryForSession } from "@/lib/erpnext/module-registry";
import {
  getCustomModuleBySlug,
  listCustomModules,
  type CustomModuleWithDoctypes,
} from "@/lib/modules/custom-modules";
import { listModuleConfig, type ModuleConfigRecord } from "@/lib/modules/module-config";
import { isFieldSchemaStale } from "@/lib/modules/publish-status";
import { getOrgErpSettings, mergeErpDefaultsForDoctype } from "@/lib/settings/erp-setup";
import { orgIdFromSession } from "@/lib/settings/org-context";
import { isPostgresStoreEnabled } from "@/lib/users/db";

export type SettingsEntity = {
  slug: string;
  label: string;
  /**
   * ERPNext DocType name — the key DocTypeConfig rows are stored under.
   * Null while a custom entity is an unpublished draft (no ERP side yet).
   */
  doctypeName: string | null;
  /** "erp" ships with ERPNext; "custom" was built in this app. */
  kind: "erp" | "custom";
  isDraft: boolean;
  /** Local field list is newer than the last publish, so ERPNext has the old one. */
  needsRepublish: boolean;
};

export type SettingsModule = {
  slug: string;
  label: string;
  subtitle: string | null;
  icon: string | null;
  color: string | null;
  /** A curated FlowOS hub, as opposed to one discovered or created. */
  isCore: boolean;
  isCustom: boolean;
  entityCount: number;
  isVisible: boolean;
  order: number;
};

export type SettingsModuleDetail = SettingsModule & {
  entities: SettingsEntity[];
  /** Present for app-created modules, whose schema lives in Postgres. */
  customModule: CustomModuleWithDoctypes | null;
};

function orgIdFor(session: Session): string {
  return orgIdFromSession(session) ?? "org_default";
}

/**
 * Company-setup values that pre-fill one entity's starting values.
 * Shown to the admin as inherited; this screen persists only its own choices,
 * so clearing an override here can never delete the company value.
 */
export async function getInheritedErpDefaults(
  session: Session,
  doctypeName: string
): Promise<Record<string, unknown>> {
  const erp = await getOrgErpSettings(orgIdFor(session));
  return mergeErpDefaultsForDoctype(doctypeName, erp);
}

function applyConfig(
  base: Omit<SettingsModule, "isVisible" | "order">,
  config: ModuleConfigRecord | undefined,
  defaultOrder: number
): SettingsModule {
  return {
    ...base,
    label: config?.label ?? base.label,
    subtitle: config?.subtitle ?? base.subtitle,
    icon: config?.icon ?? base.icon,
    color: config?.color ?? base.color,
    isVisible: config?.isVisible ?? true,
    order: config?.order ?? defaultOrder,
  };
}

/**
 * Every module an admin can configure — curated hubs, ERPNext-discovered hubs,
 * app-created published modules, and unpublished drafts. Not filtered by
 * `isVisible`, so a disabled module stays reachable in order to be re-enabled.
 */
export async function listSettingsModules(session: Session): Promise<SettingsModule[]> {
  const registry = await getModuleRegistryForSession(session);
  const orgId = orgIdFor(session);
  const configs = new Map((await listModuleConfig(orgId)).map((c) => [c.moduleSlug, c]));

  const modules: SettingsModule[] = getAllModuleHubs(registry).map((hub, index) =>
    applyConfig(
      {
        slug: hub.slug,
        label: hub.label,
        subtitle: hub.subtitle ?? null,
        icon: hub.icon ?? null,
        color: hub.color ?? null,
        isCore: CORE_MODULE_SLUGS.has(hub.slug),
        isCustom: hub.isCustom === true,
        entityCount: getDoctypesForModuleHub(registry, hub.slug).length,
      },
      configs.get(hub.slug),
      index
    )
  );

  if (isPostgresStoreEnabled()) {
    const known = new Set(modules.map((m) => m.slug));
    for (const cm of await listCustomModules(orgId)) {
      if (known.has(cm.slug)) continue;
      modules.push({
        slug: cm.slug,
        label: cm.name,
        subtitle: cm.description,
        icon: cm.icon,
        color: cm.color,
        isCore: false,
        isCustom: true,
        entityCount: cm.doctypes.length,
        isVisible: cm.isActive,
        order: cm.order,
      });
    }
  }

  return modules.sort((a, b) => a.order - b.order || a.label.localeCompare(b.label));
}

export async function getSettingsModuleDetail(
  session: Session,
  slug: string
): Promise<SettingsModuleDetail | null> {
  const registry = await getModuleRegistryForSession(session);
  const orgId = orgIdFor(session);
  const hub: ModuleHub | undefined = findModuleHub(registry, slug);

  if (hub) {
    const customModule =
      hub.isCustom === true && isPostgresStoreEnabled()
        ? await getCustomModuleBySlug(slug, orgId)
        : null;
    const localBySlug = new Map(customModule?.doctypes.map((dt) => [dt.slug, dt]));
    const entities: SettingsEntity[] = getDoctypesForModuleHub(registry, slug).map((dt) => {
      const local = localBySlug.get(dt.slug) ?? null;
      return {
        slug: dt.slug,
        label: dt.label,
        doctypeName: dt.name,
        kind: hub.isCustom ? "custom" : "erp",
        isDraft: false,
        needsRepublish: local ? isFieldSchemaStale(local) : false,
      };
    });
    const config = (await listModuleConfig(orgId)).find((c) => c.moduleSlug === slug);

    return {
      ...applyConfig(
        {
          slug: hub.slug,
          label: hub.label,
          subtitle: hub.subtitle ?? null,
          icon: hub.icon ?? null,
          color: hub.color ?? null,
          isCore: CORE_MODULE_SLUGS.has(hub.slug),
          isCustom: hub.isCustom === true,
          entityCount: entities.length,
        },
        config,
        hub.order ?? 0
      ),
      entities,
      customModule,
    };
  }

  if (!isPostgresStoreEnabled()) return null;

  const cm = await getCustomModuleBySlug(slug, orgId);
  if (!cm) return null;

  const entities: SettingsEntity[] = cm.doctypes.map((dt) => ({
    slug: dt.slug,
    label: dt.name,
    doctypeName: dt.erpnextDoctype,
    kind: "custom",
    isDraft: !dt.erpnextDoctype,
    needsRepublish: isFieldSchemaStale(dt),
  }));

  return {
    slug: cm.slug,
    label: cm.name,
    subtitle: cm.description,
    icon: cm.icon,
    color: cm.color,
    isCore: false,
    isCustom: true,
    entityCount: entities.length,
    isVisible: cm.isActive,
    order: cm.order,
    entities,
    customModule: cm,
  };
}

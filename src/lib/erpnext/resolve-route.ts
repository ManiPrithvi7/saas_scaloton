import type { Session } from "next-auth";
import {
  getCoreDocRouteBySlug,
  type CoreDocRoute,
} from "@/lib/erpnext/core-doc-routes";
import { findModuleHub, getAllModuleHubsForTenant } from "@/lib/erpnext/module-hubs";
import {
  findDoctypeInRegistry,
  getModuleRegistryForPage,
  getModuleRegistryForSession,
} from "@/lib/erpnext/module-registry";
import { buildDocHref } from "@/lib/erpnext/slugs";
import { loadResolvedDoctypeUi } from "@/lib/settings/resolve-doctype-ui";
import { assertModuleRouteAccess } from "@/lib/team/route-guard";
import { orgIdFromSession } from "@/lib/settings/org-context";

export type ResolvedDocRoute = {
  doctype: string;
  moduleSlug: string;
  doctypeSlug: string;
  moduleLabel: string;
  doctypeLabel: string;
  listTitle: string;
  listSubtitle?: string;
  listHref: string;
  newHref: string;
  moduleHref: string;
  listFields?: string[] | null;
  hiddenFields?: string[] | null;
  sectionOrder?: string[] | null;
  defaultValues?: Record<string, unknown> | null;
};

async function attachUiConfig(
  session: Session,
  route: ResolvedDocRoute
): Promise<ResolvedDocRoute> {
  const orgId = orgIdFromSession(session);
  if (!orgId) return route;
  const ui = await loadResolvedDoctypeUi(orgId, route.doctype, route.moduleSlug);
  return {
    ...route,
    listFields: ui.listFields,
    hiddenFields: ui.hiddenFields,
    sectionOrder: ui.sectionOrder,
    defaultValues: ui.defaultValues,
  };
}

function toResolved(core: CoreDocRoute): ResolvedDocRoute {
  const { moduleSlug, doctypeSlug, doctype, moduleLabel, listTitle, listSubtitle } = core;
  return {
    doctype,
    moduleSlug,
    doctypeSlug,
    moduleLabel,
    doctypeLabel: doctype,
    listTitle,
    listSubtitle,
    listHref: buildDocHref(moduleSlug, doctypeSlug),
    newHref: buildDocHref(moduleSlug, doctypeSlug, "new"),
    moduleHref: `/dashboard/${moduleSlug}`,
  };
}

export async function resolveDocRoute(
  session: Session,
  moduleSlug: string,
  doctypeSlug: string
): Promise<ResolvedDocRoute | null> {
  const registry = await getModuleRegistryForPage(session);
  // No ERP identity means no doctype can be shown as readable, so this URL resolves to
  // nothing and the caller's `notFound()` is the honest answer. A failure to reach the
  // ERP still throws, so an outage is not rendered as a missing page.
  if (!registry) return null;
  await assertModuleRouteAccess(session, registry, moduleSlug);

  const core = getCoreDocRouteBySlug(moduleSlug, doctypeSlug);
  if (core) return attachUiConfig(session, toResolved(core));

  const hit = findDoctypeInRegistry(registry, moduleSlug, doctypeSlug);
  if (!hit) return null;

  const mod = registry.modules.find((m) => m.slug === moduleSlug);
  const moduleLabel = mod?.label ?? moduleSlug;

  return attachUiConfig(session, {
    doctype: hit.name,
    moduleSlug,
    doctypeSlug,
    moduleLabel,
    doctypeLabel: hit.label,
    listTitle: hit.label,
    listHref: buildDocHref(moduleSlug, doctypeSlug),
    newHref: buildDocHref(moduleSlug, doctypeSlug, "new"),
    moduleHref: `/dashboard/${moduleSlug}`,
  });
}

export async function resolveModuleSlug(
  session: Session,
  moduleSlug: string
): Promise<{ slug: string; label: string; subtitle?: string; isCustom?: boolean } | null> {
  const registry = await getModuleRegistryForSession(session);
  await assertModuleRouteAccess(session, registry, moduleSlug);

  const orgId = orgIdFromSession(session) ?? "org_default";
  const hubs = await getAllModuleHubsForTenant(registry, orgId);
  const hub = hubs.find((h) => h.slug === moduleSlug) ?? findModuleHub(registry, moduleSlug);
  if (hub) {
    return {
      slug: hub.slug,
      label: hub.label,
      subtitle: hub.subtitle,
      isCustom: hub.isCustom,
    };
  }
  return null;
}

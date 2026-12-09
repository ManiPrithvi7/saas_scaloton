import type { DocTypeConfigRecord } from "@/lib/settings/doctype-config";
import { getDocTypeConfig } from "@/lib/settings/doctype-config";
import { parseStringArrayField } from "@/lib/settings/doctype-config";
import type { ModuleConfigRecord } from "@/lib/modules/module-config";
import { getModuleConfig } from "@/lib/modules/module-config";
import { getOrgErpSettings, mergeErpDefaultsForDoctype } from "@/lib/settings/erp-setup";

export type ResolvedDoctypeUi = {
  listFields: string[] | null;
  hiddenFields: string[] | null;
  sectionOrder: string[] | null;
  defaultValues: Record<string, unknown> | null;
};

function parseDefaultValues(raw: unknown): Record<string, unknown> | null {
  if (raw === null || raw === undefined) return null;
  if (typeof raw !== "object" || Array.isArray(raw)) return null;
  return raw as Record<string, unknown>;
}

export function resolveDoctypeUi(params: {
  doctypeConfig: DocTypeConfigRecord | null;
  moduleConfig: ModuleConfigRecord | null;
}): ResolvedDoctypeUi {
  const listFields =
    parseStringArrayField(params.doctypeConfig?.listFields) ??
    parseStringArrayField(params.moduleConfig?.defaultListFields);

  const hiddenFields =
    parseStringArrayField(params.doctypeConfig?.hiddenFields) ??
    parseStringArrayField(params.moduleConfig?.hiddenFormFields);

  const sectionOrder = parseStringArrayField(params.doctypeConfig?.sectionOrder);

  const defaultValues = parseDefaultValues(params.doctypeConfig?.defaultValues);

  return { listFields, hiddenFields, sectionOrder, defaultValues };
}

export async function loadResolvedDoctypeUi(
  orgId: string,
  doctypeName: string,
  moduleSlug: string
): Promise<ResolvedDoctypeUi> {
  const [doctypeConfig, moduleConfig, erpSettings] = await Promise.all([
    getDocTypeConfig(orgId, doctypeName),
    getModuleConfig(orgId, moduleSlug),
    getOrgErpSettings(orgId),
  ]);
  const base = resolveDoctypeUi({ doctypeConfig, moduleConfig });
  const erpDefaults = mergeErpDefaultsForDoctype(doctypeName, erpSettings);
  const mergedDefaults = {
    ...erpDefaults,
    ...(base.defaultValues ?? {}),
  };
  return {
    ...base,
    defaultValues: Object.keys(mergedDefaults).length ? mergedDefaults : null,
  };
}

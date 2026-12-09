import { validateChildTableRows } from "@/lib/erpnext/child-table-validate";
import { erpFetch } from "@/lib/erpnext/erp-fetch";
import { normalizeDoctypeMeta, type DocField, type ErpDocument } from "@/types/erpnext-meta";

/**
 * Loads child doctype meta per Table field and validates required columns on each row.
 * Used before save to avoid posting incomplete child rows to ERPNext.
 */
export async function validateDocChildTables(
  doc: ErpDocument,
  parentFields: DocField[],
  fetchMeta: (doctype: string) => Promise<DocField[]>
): Promise<{
  valid: boolean;
  byTable: Record<string, Record<number, Record<string, string>>>;
}> {
  const byTable: Record<string, Record<number, Record<string, string>>> = {};
  let valid = true;

  for (const f of parentFields) {
    if (f.fieldtype !== "Table") continue;
    const childDoctype = (f.options ?? "").split("\n")[0]?.trim();
    if (!childDoctype) continue;
    const rows = Array.isArray(doc[f.fieldname]) ? (doc[f.fieldname] as ErpDocument[]) : [];
    const childFields = await fetchMeta(childDoctype);
    const { valid: v, rowErrors } = validateChildTableRows(rows, childFields);
    if (!v) {
      valid = false;
      byTable[f.fieldname] = rowErrors;
    }
  }

  return { valid, byTable };
}

/** Browser helper: meta fetch via BFF */
export async function fetchChildFieldsFromBff(
  doctype: string,
  parentDoctype?: string
): Promise<DocField[]> {
  const params = new URLSearchParams({ doctype });
  if (parentDoctype?.trim()) params.set("parentDoctype", parentDoctype.trim());
  const res = await erpFetch(`/api/erpnext/doctype-meta?${params}`);
  const raw = await res.json();
  if (!res.ok) return [];
  return normalizeDoctypeMeta(raw).fields;
}

/**
 * Shapes for ERPNext doctype meta (from /api/v2/doctype/{doctype}/meta).
 * Field names match Frappe DocField; optional fields vary by version.
 */

export interface DocField {
  fieldname: string;
  fieldtype: string;
  label?: string;
  options?: string | null;
  reqd?: 0 | 1 | boolean;
  read_only?: 0 | 1 | boolean;
  hidden?: 0 | 1 | boolean;
  bold?: 0 | 1 | boolean;
  in_list_view?: 0 | 1 | boolean;
  collapsible?: 0 | 1 | boolean;
  depends_on?: string | null;
  mandatory_depends_on?: string | null;
  read_only_depends_on?: string | null;
  fetch_from?: string | null;
  /** JSON string of [["DocType","fieldname","=","value"]] restricting Link options */
  link_filters?: string | null;
  default?: string | null;
  description?: string | null;
  precision?: string | null;
  length?: number | null;
  /** Child DocType name for Table / Table MultiSelect */
  child_doctype?: string | null;
}

export interface DoctypeMeta {
  name?: string;
  module?: string;
  is_tree?: 0 | 1 | boolean;
  /** When false, document has no submit/cancel workflow */
  is_submittable?: 0 | 1 | boolean;
  /** Full field definitions in layout order */
  fields: DocField[];
}

/** Normalize v2 / legacy meta payloads to DoctypeMeta */
export function normalizeDoctypeMeta(raw: unknown): DoctypeMeta {
  if (!raw || typeof raw !== "object") {
    return { fields: [] };
  }
  const o = raw as Record<string, unknown>;
  const inner =
    o.data && typeof o.data === "object"
      ? (o.data as Record<string, unknown>)
      : o.message && typeof o.message === "object"
        ? (o.message as Record<string, unknown>)
        : o;
  const fields = inner.fields;
  const list = Array.isArray(fields) ? fields : [];
  return {
    name: typeof inner.name === "string" ? inner.name : typeof o.name === "string" ? o.name : undefined,
    module: typeof inner.module === "string" ? inner.module : undefined,
    is_tree: inner.is_tree as DoctypeMeta["is_tree"],
    is_submittable: inner.is_submittable as DoctypeMeta["is_submittable"],
    fields: list as DocField[],
  };
}

export type ErpDocument = Record<string, unknown>;

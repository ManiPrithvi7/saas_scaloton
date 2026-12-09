import type { DocField, DoctypeMeta, ErpDocument } from "@/types/erpnext-meta";

function parseDefault(field: DocField): unknown {
  const d = field.default;
  if (d == null || d === "") return undefined;
  switch (field.fieldtype) {
    case "Check":
      return d === "1" || d === "true" ? 1 : 0;
    case "Int":
      return parseInt(d, 10) || 0;
    case "Float":
    case "Currency":
      return parseFloat(d) || 0;
    case "Table":
    case "Table MultiSelect":
      return [];
    default:
      return d;
  }
}

export function buildEmptyDocFromMeta(meta: DoctypeMeta, overrides: ErpDocument = {}): ErpDocument {
  const doc: ErpDocument = { doctype: meta.name, docstatus: 0, __islocal: 1, ...overrides };
  for (const field of meta.fields) {
    if (field.fieldname in doc) continue;
    if (field.fieldtype === "Section Break" || field.fieldtype === "Column Break" || field.fieldtype === "Tab Break") {
      continue;
    }
    const val = parseDefault(field);
    if (val !== undefined) doc[field.fieldname] = val;
  }
  return doc;
}

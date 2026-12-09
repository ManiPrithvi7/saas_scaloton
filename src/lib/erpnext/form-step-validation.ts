import { evaluateDependsOn } from "@/lib/erpnext/depends-on";
import { validateErpDocFieldsWithZod } from "@/lib/erpnext/erp-doc-schema";
import { validateDocChildTables } from "@/lib/erpnext/validate-doc-child-tables";
import type { TabGroup } from "@/lib/erpnext/field-layout";
import type { DocField, ErpDocument } from "@/types/erpnext-meta";

const LAYOUT_ONLY = new Set([
  "Section Break",
  "Column Break",
  "Tab Break",
  "Button",
  "Heading",
  "HTML",
]);

function isTruthyFlag(v: unknown): boolean {
  return v === 1 || v === true || v === "1";
}

/** Matches ERPForm field visibility rules. */
export function isFieldVisible(field: DocField, doc: ErpDocument): boolean {
  if (isTruthyFlag(field.hidden)) return false;
  if (!evaluateDependsOn(field.depends_on, doc)) return false;
  return true;
}

export function isFieldRequired(field: DocField, doc: ErpDocument): boolean {
  if (!isFieldVisible(field, doc)) return false;
  if (!isTruthyFlag(field.reqd)) return false;
  return evaluateDependsOn(field.mandatory_depends_on ?? null, doc);
}

/** Flatten all fields in a tab (left + right columns, including tables). */
export function collectTabFields(tab: TabGroup): DocField[] {
  const out: DocField[] = [];
  for (const sec of tab.sections) {
    out.push(...sec.left, ...sec.right);
  }
  return out;
}

/** Visible, non-layout fields for a tab given current doc state. */
export function collectVisibleTabFields(tab: TabGroup, doc: ErpDocument): DocField[] {
  return collectTabFields(tab).filter(
    (f) => !LAYOUT_ONLY.has(f.fieldtype) && isFieldVisible(f, doc)
  );
}

export function tabHasVisibleFields(tab: TabGroup, doc: ErpDocument): boolean {
  return collectVisibleTabFields(tab, doc).length > 0;
}

export function validateTabStep({
  doctype,
  doc,
  tabFields,
}: {
  doctype: string;
  doc: ErpDocument;
  tabFields: DocField[];
}): { valid: boolean; fieldErrors: Record<string, string> } {
  return validateErpDocFieldsWithZod(doctype, doc, tabFields);
}

/** Validate child tables that belong to the current tab only. */
export async function validateTabChildTables(
  doc: ErpDocument,
  tabFields: DocField[],
  fetchMeta: (doctype: string) => Promise<DocField[]>
): Promise<{
  valid: boolean;
  byTable: Record<string, Record<number, Record<string, string>>>;
}> {
  const tableFields = tabFields.filter((f) => f.fieldtype === "Table");
  if (!tableFields.length) {
    return { valid: true, byTable: {} };
  }
  return validateDocChildTables(doc, tableFields, fetchMeta);
}

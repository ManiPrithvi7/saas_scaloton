import { evaluateDependsOn } from "@/lib/erpnext/depends-on";
import type { DocField, ErpDocument } from "@/types/erpnext-meta";

function isTruthyFlag(v: unknown): boolean {
  return v === 1 || v === true || v === "1";
}

/** True for unsaved documents (matches Frappe `doc.__islocal`). */
export function isNewDocument(doc: ErpDocument): boolean {
  if (isTruthyFlag(doc.__islocal)) return true;
  const name = doc.name;
  if (name === undefined || name === null || name === "") return true;
  if (typeof name === "string" && (name === "new" || name.startsWith("new-"))) return true;
  return false;
}

export interface FieldReadOnlyOptions {
  /** Whole form is read-only (submitted/cancelled doc). */
  formReadOnly?: boolean;
  /** Explicit create flow — allows editing fetched / Read Only meta fields. */
  isCreate?: boolean;
}

/**
 * Mirrors Frappe form read-only rules:
 * - `read_only_depends_on` overrides static `read_only` when set
 * - `Read Only` fieldtype and `fetch_from` fields are display-only on saved docs
 * - On create, fetched display fields are editable so users can enter values directly
 */
export function isFieldReadOnly(
  field: DocField,
  doc: ErpDocument,
  options: FieldReadOnlyOptions = {}
): boolean {
  if (options.formReadOnly) return true;

  if (field.fieldtype === "HTML") return true;

  const isCreate = options.isCreate ?? isNewDocument(doc);

  if (field.fieldtype === "Read Only" || field.fetch_from) {
    if (isCreate && field.fetch_from && field.fieldtype === "Link") return true;
    return !isCreate;
  }

  if (isCreate && isTruthyFlag(field.read_only) && !field.read_only_depends_on) {
    // Fetched links stay read-only on create; optional reference links are editable.
    if (field.fieldtype === "Link" && field.fetch_from) return true;
    const editableOnCreate = new Set([
      "Data",
      "Phone",
      "Text",
      "Small Text",
      "Long Text",
      "Text Editor",
      "Select",
      "Autocomplete",
      "Int",
      "Float",
      "Currency",
      "Link",
      "Dynamic Link",
    ]);
    if (editableOnCreate.has(field.fieldtype)) return false;
  }

  if (field.read_only_depends_on) {
    return evaluateDependsOn(field.read_only_depends_on, doc);
  }

  return isTruthyFlag(field.read_only);
}

/** Map editable-on-create Read Only meta fields to a writable control type. */
export function writableControlFieldtype(field: DocField): string {
  if (field.fieldtype !== "Read Only") return field.fieldtype;
  if (field.options === "Phone") return "Phone";
  return "Data";
}

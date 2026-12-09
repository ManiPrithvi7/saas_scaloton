import {
  looksLikeDoctypeName,
  parseStaticSelectOptions,
} from "@/lib/erpnext/select-options";
import type { DocField } from "@/types/erpnext-meta";

/**
 * Which editor a field gets. Mirrors the branches of `parseDefault` in
 * lib/erpnext/build-empty-doc.ts, because that is the function that turns these
 * values into a new document - anything it cannot type is left out of the editor.
 */
export type DefaultControlKind =
  | "link"
  | "select"
  | "dynamic"
  | "check"
  | "number"
  | "date"
  | "datetime"
  | "time"
  | "textarea"
  | "text"
  | "excluded";

const EXCLUDED = new Set([
  "Table",
  "Table MultiSelect",
  "Attach",
  "Attach Image",
  "Icon",
  "Image",
  "JSON",
  "Signature",
  "Password",
  "Read Only",
  "Button",
  "HTML",
  "HTML Editor",
  "Markdown Editor",
  "Barcode",
  "Geolocation",
  "Dynamic Link",
  "Section Break",
  "Column Break",
  "Tab Break",
  "Heading",
]);

const TEXTAREA = new Set(["Text", "Long Text", "Code", "Small Text", "Text Editor", "Markdown"]);

export function defaultControlKind(field: DocField): DefaultControlKind {
  const type = field.fieldtype;
  if (EXCLUDED.has(type)) return "excluded";
  if (type === "Check") return "check";
  if (type === "Int" || type === "Float" || type === "Currency") return "number";
  if (type === "Date") return "date";
  if (type === "Datetime") return "datetime";
  if (type === "Time") return "time";
  if (TEXTAREA.has(type)) return "textarea";

  const options = (field.options ?? "").trim();
  if (type === "Link" && options) return "link";
  if (type === "Select") {
    if (parseStaticSelectOptions(field)?.length) return "select";
    // Options naming a DocType means the value is picked per document from that list.
    return looksLikeDoctypeName(options) ? "dynamic" : "text";
  }
  return "text";
}

/** Whether a field belongs in the defaults editor at all. */
export function isDefaultValueField(field: DocField): boolean {
  const kind = defaultControlKind(field);
  return kind !== "excluded" && kind !== "dynamic";
}

/** The DocType a Link default searches, or null when the field is not a link. */
export function defaultLinkTarget(field: DocField): string | null {
  if (defaultControlKind(field) !== "link") return null;
  return (field.options ?? "").trim() || null;
}

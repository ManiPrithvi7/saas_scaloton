import type { DocField } from "@/types/erpnext-meta";

/**
 * Business-facing words for the concepts ERPNext names after its own internals.
 * Keep payload keys (fieldname, listFields, …) on the ERP names; only display text uses these.
 */
export const UX_TERMS = {
  entity: "entity",
  entities: "entities",
  tableColumns: "Table columns",
  formLayout: "Form layout",
  defaults: "Defaults",
  core: "Core",
  custom: "Custom",
  draft: "Draft",
  configure: "Configure",
} as const;

const ACRONYMS = new Set([
  "uom",
  "gst",
  "gstin",
  "tcs",
  "tds",
  "ifsc",
  "hsn",
  "pan",
  "cin",
  "po",
  "so",
  "pr",
  "si",
]);

/** `3 entities`, `1 entity`. */
export function entityCount(count: number): string {
  return `${count} ${count === 1 ? UX_TERMS.entity : UX_TERMS.entities}`;
}

/** Frappe labels that are either internal identifiers or worse than a plain-English phrase. */
const FIELD_LABEL_OVERRIDES: Record<string, string> = {
  naming_series: "Reference Format",
  docstatus: "Status",
  modified: "Last updated",
  modification_hash: "Record signature",
  creation: "Created on",
  owner: "Created by",
};

/** `customer_name` → `Customer Name`, `gst_rate` → `GST Rate`. */
export function humanizeFieldName(fieldname: string): string {
  return fieldname
    .replace(/[_-]+/g, " ")
    .replace(/([a-z\d])([A-Z])/g, "$1 $2")
    .trim()
    .split(/\s+/)
    .filter(Boolean)
    .map((word) =>
      ACRONYMS.has(word.toLowerCase())
        ? word.toUpperCase()
        : word.charAt(0).toUpperCase() + word.slice(1)
    )
    .join(" ");
}

export function fieldDisplayName(field: Pick<DocField, "fieldname" | "label">): string {
  const override = FIELD_LABEL_OVERRIDES[field.fieldname];
  if (override) return override;
  const label = field.label?.trim();
  return label ? label : humanizeFieldName(field.fieldname);
}

/**
 * Custom DocTypes are published as `{orgSlug}-{slug}`, so an ERP name can be a slug.
 * ERPNext's own names ("Sales Invoice") already read well and pass through untouched.
 */
export function entityDisplayName(doctypeName: string): string {
  const name = doctypeName.trim();
  if (!name) return name;
  return /^[a-z0-9_-]+$/.test(name) ? humanizeFieldName(name) : name;
}

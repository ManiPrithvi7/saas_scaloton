import type { DocField } from "@/types/erpnext-meta";

export type MetaLinkTarget = {
  /** ERPNext DocType name the Link field points at. */
  doctype: string;
  /** Labels of the fields on this entity that reference it. */
  via: string[];
};

/**
 * The records this entity can reference, read from its own Link fields.
 * `Dynamic Link` options name a DocType per document, so they are skipped, and so
 * are Select fields whose options happen to look like a DocType.
 */
export function linkTargetsFromMeta(
  fields: DocField[],
  labelOf: (field: DocField) => string
): MetaLinkTarget[] {
  const byTarget = new Map<string, string[]>();
  for (const field of fields) {
    if (field.fieldtype !== "Link") continue;
    const target = (field.options ?? "").trim();
    if (!target || target.includes("\n")) continue;
    const via = byTarget.get(target) ?? [];
    const label = labelOf(field);
    if (label && !via.includes(label)) via.push(label);
    byTarget.set(target, via);
  }
  return [...byTarget.entries()]
    .map(([doctype, via]) => ({ doctype, via }))
    .sort((a, b) => b.via.length - a.via.length || a.doctype.localeCompare(b.doctype));
}

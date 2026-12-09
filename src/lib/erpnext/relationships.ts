import type { DocField, ErpDocument } from "@/types/erpnext-meta";

export type LinkFilter = { targetField: string; sourceField: string };

/** Frappe persists link_filters as JSON text: [["DocType","fieldname","=","eval:doc.<local>"]] */
export function parseLinkFilters(field: DocField): LinkFilter[] {
  if (!field.link_filters) return [];
  let parsed: unknown;
  try {
    parsed = JSON.parse(field.link_filters);
  } catch {
    return [];
  }
  if (!Array.isArray(parsed)) return [];
  const out: LinkFilter[] = [];
  for (const row of parsed) {
    if (!Array.isArray(row) || row.length < 4) continue;
    const [, targetField, operator, value] = row as unknown[];
    if (typeof targetField !== "string" || operator !== "=" || typeof value !== "string") continue;
    const source = /^eval:doc\.(.+)$/.exec(value);
    if (!source?.[1]) continue;
    out.push({ targetField, sourceField: source[1] });
  }
  return out;
}

/**
 * Flat equality filters for /api/erpnext/link-search, which drops non-scalar values.
 * An unset source returns undefined rather than a filter matching nothing.
 */
export function resolveLinkFilters(field: DocField, doc: ErpDocument): Record<string, string | number | boolean> | undefined {
  const filters = parseLinkFilters(field);
  if (filters.length === 0) return undefined;
  const out: Record<string, string | number | boolean> = {};
  for (const f of filters) {
    const v = doc[f.sourceField];
    if (v === "" || v === null || v === undefined) continue;
    if (typeof v === "string" || typeof v === "number" || typeof v === "boolean") out[f.targetField] = v;
  }
  return Object.keys(out).length > 0 ? out : undefined;
}

export function parseFetchFrom(field: DocField): { linkField: string; linkedField: string } | null {
  const raw = field.fetch_from?.trim();
  if (!raw) return null;
  const sep = raw.indexOf(".");
  if (sep <= 0 || sep === raw.length - 1) return null;
  return { linkField: raw.slice(0, sep), linkedField: raw.slice(sep + 1) };
}

/** linkFieldname -> local fieldnames it populates and the linked field each reads, in meta order */
export function fetchFromGraph(
  fields: DocField[]
): Map<string, { linkDoctype: string; bindings: { local: string; linked: string }[] }> {
  const graph = new Map<string, { linkDoctype: string; bindings: { local: string; linked: string }[] }>();
  for (const field of fields) {
    const parsed = parseFetchFrom(field);
    if (!parsed) continue;
    const source = fields.find((f) => f.fieldname === parsed.linkField);
    const entry = graph.get(parsed.linkField) ?? {
      linkDoctype: (source?.options ?? "").trim(),
      bindings: [],
    };
    entry.bindings.push({ local: field.fieldname, linked: parsed.linkedField });
    graph.set(parsed.linkField, entry);
  }
  return graph;
}

async function fetchLinkedValues(
  linkDoctype: string,
  name: string,
  linkedFields: string[]
): Promise<ErpDocument | null> {
  if (!linkDoctype) return null;
  const params = new URLSearchParams({
    doctype: linkDoctype,
    fields: JSON.stringify(linkedFields),
    filters: JSON.stringify([["name", "=", name]]),
    limit_page_length: "1",
  });
  try {
    const res = await fetch(`/api/erpnext/document?${params.toString()}`);
    if (!res.ok) return null;
    const body = (await res.json()) as { data?: ErpDocument[] };
    return Array.isArray(body?.data) ? (body.data[0] ?? null) : null;
  } catch {
    return null;
  }
}

export type RelationshipResult = {
  /** Dependent fields to overwrite */
  patch: ErpDocument;
  /** Link field values this patch was derived from; stale if they moved */
  dependOn: Record<string, unknown>;
};

/**
 * Keep dependent fields coherent after an edit: a link whose filter source changed is
 * cleared, and each link that changed re-populates its fetch_from targets.
 */
export async function resolveRelationships(
  prev: ErpDocument,
  next: ErpDocument,
  fields: DocField[]
): Promise<RelationshipResult | null> {
  const changed = new Set(
    fields.filter((f) => prev[f.fieldname] !== next[f.fieldname]).map((f) => f.fieldname)
  );
  if (changed.size === 0) return null;

  const patch: ErpDocument = {};

  for (const field of fields) {
    if (field.fieldtype !== "Link") continue;
    const filters = parseLinkFilters(field);
    if (filters.length === 0) continue;
    if (filters.some((f) => changed.has(f.sourceField)) && next[field.fieldname]) {
      patch[field.fieldname] = "";
      changed.add(field.fieldname);
    }
  }

  const dependOn: Record<string, unknown> = {};
  const pending: Promise<void>[] = [];

  for (const [linkFieldname, { linkDoctype, bindings }] of fetchFromGraph(fields)) {
    if (!changed.has(linkFieldname)) continue;
    const value = next[linkFieldname];
    if (typeof value !== "string" || !value.trim()) {
      for (const b of bindings) patch[b.local] = "";
      continue;
    }
    dependOn[linkFieldname] = value;
    pending.push(
      fetchLinkedValues(linkDoctype, value, bindings.map((b) => b.linked)).then((row) => {
        for (const b of bindings) patch[b.local] = row?.[b.linked] ?? "";
      })
    );
  }

  if (pending.length > 0) await Promise.all(pending);
  if (Object.keys(patch).length === 0) return null;
  return { patch, dependOn };
}

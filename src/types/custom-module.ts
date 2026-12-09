export type FieldSchemaType =
  | "text"
  | "number"
  | "select"
  | "link"
  | "date"
  | "checkbox"
  | "textarea"
  | "currency"
  | "table";

/** Constrains a link field's options to rows whose targetField equals this doc's field. */
export type FieldLinkFilter = {
  /** Fieldname on this doctype supplying the value */
  field: string;
  /** Fieldname on the linked doctype to match against */
  targetField: string;
};

export type FieldSchemaEntry = {
  /** Immutable identity. Survives label and name edits so republish can tell a rename from a delete. */
  id: string;
  name: string;
  label: string;
  type: FieldSchemaType;
  required?: boolean;
  inListView?: boolean;
  options?: string;
  /** Only for type "table": the nested object's own fields. */
  fields?: FieldSchemaEntry[];
  /** Only for type "table": Frappe child DocType name, pinned by the server at first publish. */
  childDoctype?: string;
  /**
   * Fieldname currently live in ERPNext for this id. Server-owned; the gap between it and `name`
   * is what identifies a rename, since Frappe has no way to tell us an id.
   */
  publishedName?: string;
  linkFilters?: FieldLinkFilter[];
  /** Frappe fetch_from path: "<linkFieldOnThisDoc>.<fieldOnLinkedDoc>"; makes the field read-only */
  fetchFrom?: string;
};

export type FieldSchema = FieldSchemaEntry[];

function normalizeLinkFilters(value: unknown): FieldLinkFilter[] | undefined {
  if (!Array.isArray(value)) return undefined;
  const filters = value
    .filter(
      (f): f is FieldLinkFilter =>
        f !== null &&
        typeof f === "object" &&
        typeof (f as FieldLinkFilter).field === "string" &&
        typeof (f as FieldLinkFilter).targetField === "string"
    )
    .map((f) => ({ field: f.field.trim(), targetField: f.targetField.trim() }))
    .filter((f) => f.field !== "" && f.targetField !== "");
  return filters.length > 0 ? filters : undefined;
}

function normalizeFetchFrom(value: unknown): string | undefined {
  if (typeof value !== "string") return undefined;
  const trimmed = value.trim();
  return trimmed === "" ? undefined : trimmed;
}

/** field id → records holding a value. Keyed by id because that is what survives a rename. */
export type FieldImpact = Record<string, number>;

/** Frappe lowercases fieldnames and strips non-word characters (doctype.py:513-519). */
export const FIELDNAME_RE = /^[a-z][a-z0-9_]{0,63}$/;

/** Synthetic naming anchor; record names derive from it, so it must not be renamed or removed. */
export const ANCHOR_FIELDNAMES = new Set(["code"]);

/** Frappe's own columns, plus what make_amendable adds; never part of a user diff. */
export const SYSTEM_FIELDNAMES = new Set([
  "name",
  "owner",
  "modified",
  "modified_by",
  "creation",
  "docstatus",
  "idx",
  "parent",
  "parentfield",
  "parenttype",
  "amended_from",
  "_user_tags",
  "_comments",
  "_assign",
  "_liked_by",
  "_seen",
]);

const FIELD_TYPES = new Set<string>([
  "text",
  "number",
  "select",
  "link",
  "date",
  "checkbox",
  "textarea",
  "currency",
  "table",
]);

function mintId(): string {
  const c = globalThis.crypto;
  if (c && "randomUUID" in c) return c.randomUUID();
  return `f-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
}

export function newFieldId(): string {
  return mintId();
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function cleanFieldname(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const name = value.trim().toLowerCase();
  return FIELDNAME_RE.test(name) ? name : null;
}

/**
 * Rebuilds a schema from untrusted input, keeping only known keys. Nesting is capped at one
 * level: Frappe happily creates a Table inside a child DocType, but ChildTableGrid cannot render it.
 */
export function parseFieldSchema(value: unknown, depth = 0): FieldSchema {
  if (!Array.isArray(value)) return [];

  const out: FieldSchemaEntry[] = [];
  const seenIds = new Set<string>();
  const seenNames = new Set<string>();

  for (const row of value) {
    if (!isRecord(row)) continue;

    const name = cleanFieldname(row.name);
    const label = typeof row.label === "string" ? row.label.trim() : "";
    const type = typeof row.type === "string" ? row.type : "";
    if (!name || !label || !FIELD_TYPES.has(type)) continue;
    if (type === "table" && depth > 0) continue;
    if (seenNames.has(name)) continue;

    const rawId = typeof row.id === "string" ? row.id.trim() : "";
    const id = rawId && !seenIds.has(rawId) ? rawId : mintId();

    const entry: FieldSchemaEntry = { id, name, label, type: type as FieldSchemaType };
    if (typeof row.required === "boolean") entry.required = row.required;
    if (typeof row.inListView === "boolean") entry.inListView = row.inListView;
    if (typeof row.options === "string" && row.options.trim()) entry.options = row.options;

    const linkFilters = normalizeLinkFilters(row.linkFilters);
    if (linkFilters) entry.linkFilters = linkFilters;
    const fetchFrom = normalizeFetchFrom(row.fetchFrom);
    if (fetchFrom) entry.fetchFrom = fetchFrom;

    if (entry.type === "table") {
      entry.fields = parseFieldSchema(row.fields, depth + 1);
      const pinned = typeof row.childDoctype === "string" ? row.childDoctype.trim() : "";
      if (pinned) entry.childDoctype = pinned;
    }

    // Both are server-owned. parseFieldSchema keeps them so publish can read them back out of
    // stored JSON; the API routes overwrite them from the stored row, so client input never wins.
    const live = cleanFieldname(row.publishedName);
    if (live) entry.publishedName = live;

    seenNames.add(name);
    seenIds.add(id);
    out.push(entry);
  }

  return out;
}

export function isTableField(entry: FieldSchemaEntry): boolean {
  return entry.type === "table";
}

/** Visits every entry, parent first then each table's children. */
export function walkFieldSchema(
  schema: FieldSchema,
  visit: (entry: FieldSchemaEntry, depth: number) => void
): void {
  for (const entry of schema) {
    visit(entry, 0);
    if (entry.type === "table" && entry.fields) {
      for (const child of entry.fields) visit(child, 1);
    }
  }
}

export function tableEntries(schema: FieldSchema): FieldSchemaEntry[] {
  return schema.filter((entry) => entry.type === "table");
}

/**
 * `childDoctype` and `publishedName` describe what is live in ERPNext, so only the publish path may
 * write them. The builder round-trips them untouched, which means a PATCH could otherwise claim a
 * child DocType that was never created or fake a rename. Re-stamp them from the stored row by id.
 */
export function restoreServerOwnedFields(incoming: FieldSchema, stored: unknown): FieldSchema {
  const storedById = new Map(parseFieldSchema(stored).map((entry) => [entry.id, entry]));

  const restoreChild = (child: FieldSchemaEntry, prev?: FieldSchemaEntry): FieldSchemaEntry => {
    const next: FieldSchemaEntry = { ...child };
    delete next.publishedName;
    if (prev?.publishedName) next.publishedName = prev.publishedName;
    return next;
  };

  return incoming.map((entry) => {
    const next: FieldSchemaEntry = { ...entry };
    delete next.childDoctype;
    delete next.publishedName;

    const prev = storedById.get(entry.id);
    if (prev?.childDoctype) next.childDoctype = prev.childDoctype;
    if (prev?.publishedName) next.publishedName = prev.publishedName;
    if (entry.type === "table") {
      const prevChildren = new Map((prev?.fields ?? []).map((child) => [child.id, child]));
      next.fields = (next.fields ?? []).map((child) => restoreChild(child, prevChildren.get(child.id)));
    }
    return next;
  });
}

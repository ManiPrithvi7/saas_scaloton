import type { CustomDocType, CustomModule } from "@prisma/client";
import type { ERPNextClientInstance } from "@/lib/erpnext/client-factory";
import { invalidateCache, invalidateDoctypeCaches } from "@/lib/erpnext/cache";
import { erpnextNamespacedSlug } from "@/lib/organizations/org";
import { childDoctypeName, fitDoctypeName } from "@/lib/erpnext/doctype-names";
import { invalidateVerbsForDoctypes } from "@/lib/auth/session-snapshot";
import {
  ANCHOR_FIELDNAMES,
  SYSTEM_FIELDNAMES,
  parseFieldSchema,
  type FieldSchema,
  type FieldSchemaEntry,
} from "@/types/custom-module";

export type ErpField = Record<string, unknown> & {
  fieldname: string;
  fieldtype: string;
  options?: string;
  reqd?: number;
  in_list_view?: number;
  read_only?: number;
  fetch_from?: string;
  link_filters?: string;
};

/** Frappe fieldnames are capped at 64; DocType names at 61. */
const MAX_FIELDNAME_LEN = 64;
const PAGE_SIZE = 200;

const FIELD_TYPE_MAP: Record<string, string> = {
  text: "Data",
  number: "Float",
  select: "Select",
  link: "Link",
  date: "Date",
  checkbox: "Check",
  textarea: "Text",
  currency: "Currency",
  table: "Table",
};

function frappeFieldtype(entry: FieldSchemaEntry): string {
  const fieldtype = FIELD_TYPE_MAP[entry.type];
  if (!fieldtype) throw new Error(`Unknown field type "${entry.type}" on field "${entry.label}".`);
  return fieldtype;
}

/**
 * Builds the DocField row for a field that does not exist in ERPNext yet.
 * Exported for unit tests.
 */
export function toErpField(entry: FieldSchemaEntry): ErpField {
  const fieldtype = frappeFieldtype(entry);
  const field: ErpField = { fieldname: entry.name, label: entry.label, fieldtype };

  if (entry.type === "table") {
    // check_link_table_options (doctype.py:1332) throws if a Table field has no options.
    if (!entry.childDoctype) {
      throw new Error(`Nested object "${entry.label}" has no child DocType pinned.`);
    }
    field.options = entry.childDoctype;
  } else if (entry.options?.trim()) {
    field.options = entry.options;
  }

  if (entry.required) field.reqd = 1;
  if (entry.inListView) field.in_list_view = 1;

  if (entry.fetchFrom) {
    field.fetch_from = entry.fetchFrom;
    field.read_only = 1;
    // Frappe writes the value, so mandating it would block a create the autofill satisfies later.
    field.reqd = 0;
  }
  if (entry.type === "link" && entry.linkFilters?.length) {
    field.link_filters = JSON.stringify(
      entry.linkFilters.map((f) => [entry.options, f.targetField, "=", `eval:doc.${f.field}`])
    );
  }
  return field;
}

function anchorField(): ErpField {
  return { fieldname: "code", label: "Code", fieldtype: "Data", reqd: 1, in_list_view: 1 };
}

export function validateFieldSchemaForPublish(schema: unknown): string[] {
  const fields = parseFieldSchema(schema);
  if (fields.length === 0) return ["At least one field is required"];

  const errors: string[] = [];

  const checkLevel = (entries: FieldSchemaEntry[], scope: string) => {
    const seen = new Set<string>();
    const byName = new Map(entries.map((f) => [f.name, f]));
    for (const f of entries) {
      if (SYSTEM_FIELDNAMES.has(f.name)) {
        errors.push(`${scope}Field "${f.label}" is called "${f.name}", which ERPNext reserves.`);
        continue;
      }
      if (f.name.length > MAX_FIELDNAME_LEN) {
        errors.push(`${scope}Field name "${f.name}" is longer than ${MAX_FIELDNAME_LEN} characters.`);
        continue;
      }
      if (seen.has(f.name)) {
        errors.push(`${scope}Two fields share the name "${f.name}".`);
        continue;
      }
      seen.add(f.name);

      // Both write a DocType property Frappe evaluates at runtime, so a dangling reference would
      // only surface as a silently empty field or a broken link search on every record.
      if (f.fetchFrom) {
        const [linkName, targetField] = f.fetchFrom.split(".");
        if (!targetField) {
          errors.push(`${scope}Field "${f.label}": fetch from must be "<link field>.<field on link>"`);
        } else {
          const source = byName.get(linkName);
          if (!source || source.type !== "link") {
            errors.push(`${scope}Field "${f.label}": fetch from must reference a link field on this entity`);
          }
        }
      }
      for (const filter of f.linkFilters ?? []) {
        if (!byName.has(filter.field)) {
          errors.push(`${scope}Field "${f.label}": filter references unknown field "${filter.field}"`);
        }
      }

      if (f.type === "table") {
        if (!f.fields || f.fields.length === 0) {
          errors.push(`${scope}Nested object "${f.label}" needs at least one field.`);
        } else {
          checkLevel(f.fields, `Nested object "${f.label}": `);
        }
      } else if ((f.type === "select" || f.type === "link") && !f.options?.trim()) {
        errors.push(`${scope}Field "${f.label}" requires options.`);
      }
    }
  };

  checkLevel(fields, "");
  return errors;
}

async function docTypeExists(client: ERPNextClientInstance, name: string): Promise<boolean> {
  const { data } = await client.list<{ name: string }>("DocType", {
    filters: [["name", "=", name]],
    fields: ["name"],
    limit_page_length: 1,
  });
  return data.length > 0;
}

/**
 * Reads the stored DocField rows. `client.get("DocType", name)` is deliberate: getDoctypeMeta goes
 * through frappe.get_meta, which merges Custom Fields and DocType Layout rows, and re-adopting
 * those into tabDocField would claim fields we do not own.
 */
async function readDocTypeFields(
  client: ERPNextClientInstance,
  name: string
): Promise<ErpField[] | null> {
  if (!(await docTypeExists(client, name))) return null;
  const doc = await client.get<{ fields?: ErpField[] }>("DocType", name);
  return Array.isArray(doc?.fields) ? doc.fields : [];
}

/**
 * A rename is `publishedName !== name`. Frappe has no field identity of its own, and the builder
 * derives `name` from the label, so the id is what the server stamped at publish time.
 */
type FieldPlan = {
  adds: string[];
  renames: { from: string; to: string; fieldtype: string }[];
  removes: string[];
  retypes: { fieldname: string; from: string; to: string }[];
  noop: boolean;
};

/**
 * Copies Frappe's live row forward and layers only the properties the builder owns on top, so
 * read_only, unique, search_index, default, precision and length written elsewhere survive.
 */
function mergeLiveRow(live: ErpField, entry: FieldSchemaEntry): ErpField {
  const next = toErpField(entry);
  const merged: ErpField = { ...live };

  merged.fieldname = entry.publishedName || entry.name;
  merged.label = next.label as string;
  merged.fieldtype = next.fieldtype as string;

  if (entry.type === "table") {
    merged.options = next.options;
  } else if (next.options !== undefined) {
    merged.options = next.options;
  } else {
    delete merged.options;
  }

  if (next.reqd === 1) merged.reqd = 1;
  else delete merged.reqd;
  if (next.in_list_view === 1) merged.in_list_view = 1;
  else delete merged.in_list_view;

  // The relationship pair travels together: a row that stops fetching has to drop the path too,
  // or Frappe keeps filling a field the admin un-bound.
  if (next.fetch_from !== undefined) {
    merged.fetch_from = next.fetch_from;
    merged.read_only = 1;
  } else {
    delete merged.fetch_from;
  }
  if (next.link_filters !== undefined) merged.link_filters = next.link_filters;
  else delete merged.link_filters;

  return merged;
}

function reindex(fields: ErpField[]): ErpField[] {
  return fields.map((f, i) => ({ ...f, idx: i + 1 }));
}

/**
 * Mirrors set_default_in_list_view (doctype.py:287): when nothing is flagged, Frappe marks the
 * first four mandatory fields itself. Echoing that back is what keeps a republish of an untouched
 * DocType a true no-op instead of a write that clears the flag Frappe just set.
 */
function applyListViewControllerDefaults(fields: ErpField[]): void {
  if (fields.some((f) => f.in_list_view)) return;
  let marked = 0;
  for (const f of fields) {
    if (marked === 4) break;
    if (f.reqd && f.fieldtype !== "Table") {
      f.in_list_view = 1;
      marked += 1;
    }
  }
}

/**
 * Builds the DocField array to send. `includeOld` keeps the pre-rename rows so their values stay
 * readable while they are copied across; the second pass drops them and orphans the columns.
 */
function buildPayload(
  desired: FieldSchemaEntry[],
  actual: ErpField[],
  isChild: boolean,
  includeOld: boolean
): { fields: ErpField[]; plan: FieldPlan } {
  const actualByName = new Map(actual.map((f) => [String(f.fieldname), f]));
  const fields: ErpField[] = [];
  const plan: FieldPlan = { adds: [], renames: [], removes: [], retypes: [], noop: false };
  const claimed = new Set<string>();

  for (const entry of desired) {
    if (entry.type === "table") {
      if (!entry.childDoctype) {
        throw new Error(`Nested object "${entry.label}" has no child DocType pinned.`);
      }
      if (entry.publishedName && entry.publishedName !== entry.name) {
        // Child rows store this fieldname as their `parentfield`; renaming the slot would
        // strand every row already saved under the old one. The label and all inner fields rename freely.
        throw new Error(
          `Nested object "${entry.label}" cannot be renamed once published — stored rows are linked to it by name. Change its label instead.`
        );
      }
    }

    const live = entry.publishedName ? actualByName.get(entry.publishedName) : undefined;

    if (!live) {
      // Legacy rows carry no publishedName; adopt a matching live column instead of adding a duplicate.
      const adoptable = actualByName.get(entry.name);
      if (adoptable) {
        fields.push(mergeLiveRow(adoptable, entry));
        claimed.add(entry.name);
        if (adoptable.fieldtype !== frappeFieldtype(entry)) {
          plan.retypes.push({ fieldname: entry.name, from: String(adoptable.fieldtype), to: frappeFieldtype(entry) });
        }
      } else {
        fields.push(toErpField(entry));
        plan.adds.push(entry.name);
      }
      continue;
    }

    if (live.fieldname !== entry.name) {
      plan.renames.push({ from: entry.publishedName!, to: entry.name, fieldtype: frappeFieldtype(entry) });
      if (includeOld) {
        fields.push(live);
        claimed.add(live.fieldname);
      }
      fields.push(toErpField(entry));
      claimed.add(entry.name);
      continue;
    }

    if (live.fieldtype !== frappeFieldtype(entry)) {
      plan.retypes.push({ fieldname: entry.name, from: String(live.fieldtype), to: frappeFieldtype(entry) });
    }
    fields.push(mergeLiveRow(live, entry));
    claimed.add(entry.name);
  }

  // Unclaimed live rows are fields the admin removed: their definition drops out of tabDocField and
  // the column stays behind with its values, which is what makes re-adding the name a restore.
  // Frappe owns the system columns and regenerates them on save, so they are never echoed back.
  for (const row of actual) {
    const name = String(row.fieldname);
    if (claimed.has(name) || SYSTEM_FIELDNAMES.has(name) || ANCHOR_FIELDNAMES.has(name)) continue;
    plan.removes.push(name);
  }

  if (!isChild && !claimed.has("code") && !fields.some((f) => f.fieldname === "code")) {
    fields.unshift(anchorField());
  }

  applyListViewControllerDefaults(fields);
  const ordered = reindex(fields);

  plan.noop =
    plan.adds.length === 0 &&
    plan.renames.length === 0 &&
    plan.removes.length === 0 &&
    plan.retypes.length === 0 &&
    ordered.every((f) => {
      const live = actualByName.get(String(f.fieldname));
      return (
        !!live &&
        live.idx === f.idx &&
        live.label === f.label &&
        live.fieldtype === f.fieldtype &&
        (live.options ?? "") === (f.options ?? "") &&
        (live.reqd ? 1 : 0) === (f.reqd ? 1 : 0) &&
        (live.in_list_view ? 1 : 0) === (f.in_list_view ? 1 : 0) &&
        (live.fetch_from ?? "") === (f.fetch_from ?? "") &&
        (live.link_filters ?? "") === (f.link_filters ?? "")
      );
    });

  return { fields: ordered, plan };
}

async function saveDocType(
  client: ERPNextClientInstance,
  name: string,
  payload: Record<string, unknown>,
  exists: boolean
): Promise<void> {
  if (exists) {
    try {
      await client.update("DocType", name, payload);
    } catch (err) {
      // Only a doc that vanished since the read justifies creating it. Falling through on a 403 or a
      // validation error would report the retry's failure instead of the real one.
      if (client.parseError(err).status !== 404) throw err;
      await client.create("DocType", payload);
    }
  } else {
    await client.create("DocType", payload);
  }
}

/**
 * Frappe only lets you edit a DocType if you can edit the DocType doctype itself, so a table needs no
 * DocPerm rows of its own (set_defaults_for_single_and_table, doctype.py:281, discards them anyway);
 * row access to a table always comes from its parent.
 */
function adminPermissions(submittable: boolean) {
  return [
    {
      role: "System Manager",
      read: 1,
      write: 1,
      create: 1,
      delete: 1,
      submit: submittable ? 1 : 0,
      cancel: submittable ? 1 : 0,
      amend: submittable ? 1 : 0,
    },
  ];
}

function childPayload(childName: string, moduleName: string, fields: ErpField[]): Record<string, unknown> {
  return {
    name: childName,
    module: moduleName,
    custom: 1,
    istable: 1,
    issingle: 0,
    // make_amendable (doctype.py:906) would bolt an amended_from Link and a docstatus onto a grid row.
    is_submittable: 0,
    // Omitted, not "field:code": Frappe names child rows with a hash, and validate_empty_name
    // (doctype.py:1138) skips the naming warning for tables.
    fields,
    // No permissions: set_defaults_for_single_and_table (doctype.py:281) empties them for istable.
  };
}

function parentPayload(
  doctypeName: string,
  moduleName: string,
  fields: ErpField[],
  isSubmittable: boolean
): Record<string, unknown> {
  return {
    name: doctypeName,
    module: moduleName,
    custom: 1,
    istable: 0,
    issingle: 0,
    is_submittable: isSubmittable ? 1 : 0,
    autoname: "field:code",
    naming_rule: "By fieldname",
    fields,
    permissions: adminPermissions(isSubmittable),
  };
}

/**
 * Moves values from an old column into the new one before the old definition is dropped.
 * frappe.client.bulk_update loads and saves whole documents, so a submitted parent cannot be
 * rewritten this way; those rows are counted and reported rather than silently skipped.
 *
 * `through` marks a child table. Its rows are then projected off the parent's Table field instead of
 * queried as a table of their own: a table has no permissions of its own and Frappe answers its
 * metadata from a per-worker cache that a just-finished DocType save has not reached, so a direct
 * table query intermittently fails with "Insufficient Permission for <child>".
 */
async function copyRenamedValues(
  client: ERPNextClientInstance,
  target: string,
  renames: { from: string; to: string }[],
  through?: { parent: string; slot: string }
): Promise<{ copied: number; failed: number; error?: string }> {
  let copied = 0;
  let failed = 0;
  let error: string | undefined;
  const col = (fieldname: string) => (through ? `${through.slot}.${fieldname}` : fieldname);

  for (const rename of renames) {
    for (let start = 0; ; start += PAGE_SIZE) {
      const rows = await client.postMethodPath<Record<string, unknown>[]>(
        "frappe.client.get_list",
        {
          doctype: through?.parent ?? target,
          fields: [col("name"), col(rename.from)],
          filters: JSON.stringify([[col(rename.from), "is", "set"]]),
          order_by: `${col("name")} asc`,
          limit_page_length: PAGE_SIZE,
          limit_start: start,
        }
      );
      if (rows.length === 0) break;

      const docs = rows
        .filter((row) => row[rename.from] !== null && row[rename.from] !== undefined && row[rename.from] !== "")
        .map((row) => ({ doctype: target, docname: row.name, [rename.to]: row[rename.from] }));

      if (docs.length > 0) {
        const result = await client.postMethodPath<{ failed_docs?: { exc?: string }[] }>(
          "frappe.client.bulk_update",
          { docs: JSON.stringify(docs) }
        );
        const failures = result?.failed_docs ?? [];
        // Frappe answers with a python traceback per row; the line that raised is the last one.
        if (failures.length && !error) {
          const lines = String(failures[0]?.exc ?? "").split("\n").map((l) => l.trim()).filter(Boolean);
          error = lines.slice(-14).join(" <- ") || `${target} row refused to save`;
        }
        copied += docs.length - failures.length;
        failed += failures.length;
      }

      if (rows.length < PAGE_SIZE) break;
    }
  }

  return { copied, failed, error };
}

export type DocTypeSyncResult = {
  status: "published" | "unchanged" | "failed";
  doctype: string;
  schema: FieldSchema;
  children: { childDoctype: string; status: "created" | "updated" | "unchanged"; adds: string[] }[];
  adds: string[];
  renames: { from: string; to: string }[];
  removes: string[];
  retypes: { fieldname: string; from: string; to: string }[];
  rowsCopied: number;
  rowsFailed: number;
  /** why the first row refused to move, when rowsFailed > 0 */
  copyError?: string;
  error?: string;
};

function emptyResult(doctype: string, schema: FieldSchema): DocTypeSyncResult {
  return {
    status: "unchanged",
    doctype,
    schema,
    children: [],
    adds: [],
    renames: [],
    removes: [],
    retypes: [],
    rowsCopied: 0,
    rowsFailed: 0,
  };
}

async function upsertModuleDef(client: ERPNextClientInstance, moduleName: string): Promise<void> {
  const { data } = await client.list<{ name: string }>("Module Def", {
    filters: [["module_name", "=", moduleName]],
    fields: ["name"],
    limit_page_length: 1,
  });
  if (data.length > 0) return;
  await client.create("Module Def", { module_name: moduleName, app_name: "erpnext", custom: 1 });
}

/**
 * Records which child DocTypes now exist, so the next publish reuses them instead of deriving a
 * fresh name and orphaning the table that was just created.
 */
function pinChildren(schema: FieldSchema, childNames: Map<string, string>): FieldSchema {
  return schema.map((entry) => {
    if (entry.type !== "table") return entry;
    const childDoctype = childNames.get(entry.id);
    return childDoctype ? { ...entry, childDoctype } : entry;
  });
}

/** Stamps every field the successful parent write just made live, so the next publish can tell an edit from a rename. */
function pinPublished(schema: FieldSchema): FieldSchema {
  return schema.map((entry) => ({
    ...entry,
    publishedName: entry.name,
    fields:
      entry.type === "table"
        ? (entry.fields ?? []).map((child) => ({ ...child, publishedName: child.name }))
        : entry.fields,
  }));
}

/**
 * `err.message` alone is "Request failed with status code 403"; parseError unwraps the Frappe
 * message, which is the only part an admin can act on.
 */
function failureMessage(client: ERPNextClientInstance, err: unknown): string {
  const { message } = client.parseError(err);
  return message || (err instanceof Error ? err.message : String(err));
}

export async function syncCustomDocType(
  client: ERPNextClientInstance,
  module: CustomModule,
  config: CustomDocType,
  orgSlug: string
): Promise<DocTypeSyncResult> {
  const desired = parseFieldSchema(config.fieldSchema);
  const erpModuleName = erpnextNamespacedSlug(orgSlug, module.slug);
  const doctypeName = fitDoctypeName(
    config.erpnextDoctype ?? erpnextNamespacedSlug(orgSlug, config.slug)
  );

  const result = emptyResult(doctypeName, desired);
  const touched = new Set<string>([doctypeName]);
  /** Only children whose DocType save actually succeeded, so a partial run still pins what exists. */
  const childNames = new Map<string, string>();

  const clearCaches = () => {
    // Frappe's DocType.on_update already drops the saved doctype's own metadata; only our copies are
    // ours to drop. There is no whitelisted endpoint to poke Frappe's cache from here, and
    // frappe.desk.form.meta.clear_cache does not exist in Frappe 16.
    invalidateDoctypeCaches(touched);
    invalidateCache("modules:");
    // A publish can add DocPerms alongside fields, and a verb memoized before this
    // save would keep denying a member the schema just opened up.
    invalidateVerbsForDoctypes(touched);
  };

  try {
    await upsertModuleDef(client, erpModuleName);

    const actual = await readDocTypeFields(client, doctypeName);
    const firstPublish = actual === null;

    // check_child_table_options needs every Table target to exist before the parent is saved.
    for (const entry of desired.filter((e) => e.type === "table")) {
      const childName = fitDoctypeName(entry.childDoctype ?? childDoctypeName(doctypeName, entry.name));
      touched.add(childName);

      const childActual = await readDocTypeFields(client, childName);
      const childDesired = parseFieldSchema(entry.fields);
      const childBuild = buildPayload(childDesired, childActual ?? [], true, false);

      if (!(childActual !== null && childBuild.plan.noop)) {
        // A rename inside a nested object needs the same two-pass dance on the child table.
        if (childBuild.plan.renames.length > 0) {
          const phaseOne = buildPayload(childDesired, childActual ?? [], true, true);
          await saveDocType(
            client,
            childName,
            childPayload(childName, erpModuleName, phaseOne.fields),
            childActual !== null
          );
          const copy = await copyRenamedValues(client, childName, childBuild.plan.renames, {
            parent: doctypeName,
            slot: entry.publishedName ?? entry.name,
          });
          result.rowsCopied += copy.copied;
          result.rowsFailed += copy.failed;
          result.copyError ??= copy.error;
        }

        await saveDocType(
          client,
          childName,
          childPayload(childName, erpModuleName, childBuild.fields),
          childActual !== null
        );
      }

      childNames.set(entry.id, childName);
      result.children.push({
        childDoctype: childName,
        status: childActual === null ? "created" : childBuild.plan.noop ? "unchanged" : "updated",
        adds: childBuild.plan.adds,
      });
    }

    const pinned = pinChildren(desired, childNames);
    const build = buildPayload(pinned, actual ?? [], false, false);

    result.adds = build.plan.adds;
    result.renames = build.plan.renames.map(({ from, to }) => ({ from, to }));
    result.removes = build.plan.removes;
    result.retypes = build.plan.retypes;
    result.schema = pinned;

    if (!firstPublish && build.plan.noop && result.children.every((c) => c.status === "unchanged")) {
      result.schema = pinPublished(pinned);
      return result;
    }

    if (build.plan.renames.length > 0) {
      const phaseOne = buildPayload(pinned, actual ?? [], false, true);
      await saveDocType(
        client,
        doctypeName,
        parentPayload(doctypeName, erpModuleName, phaseOne.fields, config.isSubmittable),
        !firstPublish
      );
      const copy = await copyRenamedValues(client, doctypeName, build.plan.renames);
      result.rowsCopied += copy.copied;
      result.rowsFailed += copy.failed;
      result.copyError ??= copy.error;
    }

    await saveDocType(
      client,
      doctypeName,
      parentPayload(doctypeName, erpModuleName, build.fields, config.isSubmittable),
      !firstPublish
    );

    clearCaches();
    result.status = "published";
    result.schema = pinPublished(pinned);
    return result;
  } catch (err) {
    // The caller must still persist result.schema: an unpinned child DocType is re-derived on the
    // next publish and leaves the one just created orphaned in the site.
    clearCaches();
    result.status = "failed";
    result.schema = pinChildren(desired, childNames);
    result.error = failureMessage(client, err);
    return result;
  }
}

/**
 * How many stored records would lose their visible value if a field definition disappeared.
 * The column and its values survive either way — this only drives the "are you sure" prompt.
 * `parent` is required for a child table, whose rows are authorised through the parent.
 */
export async function countFieldUsage(
  client: ERPNextClientInstance,
  doctype: string,
  fieldname: string,
  parent?: string
): Promise<number> {
  try {
    const count = await client.postMethodPath<number | string>("frappe.client.get_count", {
      doctype,
      ...(parent ? { parent_doctype: parent } : {}),
      filters: JSON.stringify([[fieldname, "is", "set"]]),
    });
    return typeof count === "number" ? count : Number.parseInt(String(count), 10) || 0;
  } catch {
    return 0;
  }
}

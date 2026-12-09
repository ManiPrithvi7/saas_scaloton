/**
 * Live end-to-end proof for nested objects over REST. Needs erpnext-backend-1 up.
 *   ERNEXT_TIMEOUT_MS=120000 npx tsx --env-file=.env --env-file=.env.local scripts/live-nested-publish.ts
 * Everything it creates is named probe-* ; teardown drops them plus any earlier probe leftovers.
 */
import { execFileSync } from "node:child_process";
import { getServiceERPNextClient, type ERPNextClientInstance } from "../src/lib/erpnext/client-factory";
import { syncCustomDocType } from "../src/lib/erpnext/doctype-sync";
import type { CustomDocType, CustomModule } from "@prisma/client";
import type { FieldSchema, FieldSchemaEntry } from "../src/types/custom-module";

const ORG = "probe";
const MODULE = { slug: "fleet" } as CustomModule;
const PARENT = "probe-driver";
const CHILD = "probe-driver-addresses";

let failures = 0;
function check(label: string, ok: boolean, detail = "") {
  console.log(`${ok ? "PASS" : "FAIL"}  ${label}${detail ? ` — ${detail}` : ""}`);
  if (!ok) failures += 1;
}

function python(program: string): string {
  return execFileSync(
    "docker",
    ["exec", "-i", "-w", "/home/frappe/frappe-bench", "erpnext-backend-1", "./env/bin/python", "-"],
    { input: program, encoding: "utf8", maxBuffer: 64 * 1024 * 1024 }
  );
}

/** Runs parameterised SQL against the site database through frappe's own connection. */
function sql(queries: { q: string; p?: Record<string, unknown> }[]): string[][][] {
  const program = `import json, os
import frappe
frappe.init(site="frontend", sites_path="sites")
frappe.connect()
cells = lambda r: [("" if c is None else str(c)) for c in r]
run = lambda i: frappe.db.sql(i["q"], i["p"]) if i.get("p") else frappe.db.sql(i["q"])
out = [[cells(row) for row in run(i)] for i in json.loads(os.environ["PROBE_SQL"])]
print("@@" + json.dumps(out))
`;
  const raw = execFileSync(
    "docker",
    ["exec", "-i", "-e", `PROBE_SQL=${JSON.stringify(queries)}`, "-w", "/home/frappe/frappe-bench", "erpnext-backend-1", "./env/bin/python", "-"],
    { input: program, encoding: "utf8", maxBuffer: 64 * 1024 * 1024 }
  );
  const marker = raw.lastIndexOf("@@");
  if (marker === -1) throw new Error(`probe produced no result:\n${raw}`);
  return JSON.parse(raw.slice(marker + 2)) as string[][][];
}

const one = (q: string, p?: Record<string, unknown>) => sql([{ q, p }])[0];

/**
 * MySQLdb escapes a `%` inside a bound value to `\%`, which LIKE then treats as a literal percent,
 * so prefix filters never match. Fetch the column and filter in code instead.
 */
function namesWith(prefixes: string[], query: string, col = 0): string[] {
  return one(query)
    .map((r) => r[col])
    .filter((n) => prefixes.some((p) => n.startsWith(p)));
}

function tableNames(): string[] {
  return one("select table_name from information_schema.tables where table_schema=database()").map((r) => r[0]);
}

function columns(doctype: string): string[] {
  return one("select column_name from information_schema.columns where table_schema=database() and table_name=%(t)s", { t: `tab${doctype}` })
    .map((r) => r[0].toLowerCase());
}

const FIELD_KEYS = ["fieldname", "label", "fieldtype", "options", "idx", "reqd", "in_list_view"] as const;

function docFields(doctype: string): Record<string, string>[] {
  return one(
    `select ${FIELD_KEYS.join(", ")} from tabDocField where parent=%(d)s order by cast(idx as decimal)`,
    { d: doctype }
  ).map((row) => Object.fromEntries(FIELD_KEYS.map((k, i) => [k, row[i]])));
}

/** Records DocType writes so an unchanged publish can be proven to write nothing. */
function withWriteLog(client: ERPNextClientInstance) {
  const writes: string[] = [];
  const wrapped = new Proxy(client, {
    get(target, prop) {
      const value = Reflect.get(target, prop);
      if (typeof value !== "function") return value;
      const bound = value.bind(target) as (...args: unknown[]) => unknown;
      if (prop === "create") {
        return (doctype: string, doc: Record<string, unknown>) => {
          if (doctype === "DocType") writes.push(`create ${String(doc.name)}`);
          return bound(doctype, doc);
        };
      }
      if (prop === "update") {
        return (doctype: string, name: string, ...rest: unknown[]) => {
          if (doctype === "DocType") writes.push(`update ${name}`);
          return bound(doctype, name, ...rest);
        };
      }
      return bound;
    },
  });
  return { client: wrapped, writes, reset: () => (writes.length = 0) };
}

function entry(id: string, name: string, label: string, type: string, extra: Record<string, unknown> = {}): FieldSchemaEntry {
  return { id, name, label, type, ...extra } as FieldSchemaEntry;
}

function config(fieldSchema: FieldSchema, extra: Partial<CustomDocType> = {}): CustomDocType {
  return { id: "dt1", slug: "driver", name: "Driver", isSubmittable: false, erpnextDoctype: PARENT, fieldSchema, ...extra } as CustomDocType;
}

const BASE_SCHEMA: FieldSchema = [
  entry("f0", "code", "Code", "text", { required: true }),
  entry("f1", "full_name", "Full Name", "text"),
  entry("t1", "addresses", "Addresses", "table", {
    fields: [entry("c1", "line1", "Line 1", "text", { required: true }), entry("c2", "city", "City", "text")],
  }),
];

const mapEntries = (schema: FieldSchema, fn: (e: FieldSchemaEntry) => FieldSchemaEntry): FieldSchema => schema.map(fn);
const mapChildFields = (schema: FieldSchema, fn: (c: FieldSchemaEntry) => FieldSchemaEntry): FieldSchema =>
  mapEntries(schema, (e) => (e.type === "table" ? { ...e, fields: (e.fields ?? []).map(fn) } : e));

async function main() {
  const site = withWriteLog(getServiceERPNextClient());

  const dirty = [
    ...namesWith(["probe", "zz-"], "select name from tabDocType"),
    ...tableNames().filter((t) => t.toLowerCase().startsWith("tabprobe") || t.toLowerCase().startsWith("tabzz")),
  ];
  check("site starts clean", dirty.length === 0, dirty.join(","));
  if (dirty.length > 0) return;

  console.log("=== Phase 3: first publish creates the child before the parent ===");
  const first = await syncCustomDocType(site.client, MODULE, config(BASE_SCHEMA, { erpnextDoctype: null }), ORG);
  console.log("writes:", site.writes, "result:", JSON.stringify({ status: first.status, children: first.children, adds: first.adds, error: first.error }));
  check("publish succeeded", first.status === "published", first.error ?? "");
  check("child written before parent", site.writes.join(" | ") === `create ${CHILD} | create ${PARENT}`, site.writes.join(" | "));
  check("both tables exist", [CHILD, PARENT].every((t) => tableNames().includes(`tab${t}`)), tableNames().filter((t) => t.startsWith("tabprobe")).join(","));

  const childCols = columns(CHILD);
  check("child carries the frappe link columns", ["parent", "parentfield", "parenttype"].every((c) => childCols.includes(c)), childCols.join(","));
  check("child carries its own columns", childCols.includes("line1") && childCols.includes("city"), childCols.join(","));
  const parentCols = columns(PARENT);
  check("parent has code + full_name", parentCols.includes("code") && parentCols.includes("full_name"), parentCols.join(","));
  check("Table field claims no parent column", !parentCols.includes("addresses"), parentCols.join(","));
  const tableField = docFields(PARENT).find((f) => f.fieldtype === "Table");
  check("Table options point at the child", tableField?.options === CHILD, `${tableField?.fieldname}=${tableField?.options}`);
  check("child is istable", one("select istable from tabDocType where name=%(d)s", { d: CHILD })[0][0] === "1");
  check("child has no autoname", one("select autoname from tabDocType where name=%(d)s", { d: CHILD })[0][0] === "");
  check("published schema carries the pin", first.schema.find((e) => e.type === "table")?.childDoctype === CHILD);

  console.log("\n=== Phase 3b: records save through the Table field ===");
  const doc = (await site.client.create(PARENT, {
    code: "A1",
    full_name: "Dev",
    addresses: [
      { line1: "1 High St", city: "Chennai" },
      { line1: "2 Low St", city: "Mumbai" },
    ],
  })) as { name: string };
  check("record named by the code anchor", doc.name === "A1", doc.name);
  const rows = one(`select name, parent, parentfield, idx, line1, city from \`tab${CHILD}\` order by cast(idx as decimal)`);
  check("two child rows stored", rows.length === 2, JSON.stringify(rows));
  check("rows point back at the slot", rows.every((r) => r[1] === "A1" && r[2] === "addresses"), JSON.stringify(rows.map((r) => [r[1], r[2], r[3]])));

  console.log("\n=== Phase 4: republishing the stored schema writes nothing ===");
  site.reset();
  const again = await syncCustomDocType(site.client, MODULE, config(first.schema), ORG);
  check("status is unchanged", again.status === "unchanged", `${again.status} ${again.error ?? ""}`);
  check("zero DocType writes", site.writes.length === 0, site.writes.join(" | "));
  check("frappe's list-view flag survived", docFields(PARENT).some((f) => f.fieldname === "code" && f.in_list_view === "1"), JSON.stringify(docFields(PARENT).map((f) => [f.fieldname, f.idx, f.in_list_view])));

  let live = again.schema.length ? again.schema : first.schema;

  console.log("\n=== Phase 5a: rename a published field inside the nested object ===");
  site.reset();
  const renamed = await syncCustomDocType(
    site.client,
    MODULE,
    config(mapChildFields(live, (c) => (c.name === "city" ? { ...c, name: "town" } : c))),
    ORG
  );
  console.log("writes:", site.writes, "copied:", renamed.rowsCopied, "failed:", renamed.rowsFailed, "error:", renamed.error);
  console.log("copy error:", renamed.copyError);
  check("both rows copied", renamed.rowsCopied === 2 && renamed.rowsFailed === 0, `${renamed.rowsCopied} copied / ${renamed.rowsFailed} failed ${renamed.copyError ?? ""}`);
  const afterRename = one(`select line1, town from \`tab${CHILD}\` where parent='A1' order by town`);
  check("values readable under the new name", JSON.stringify(afterRename) === JSON.stringify([["1 High St", "Chennai"], ["2 Low St", "Mumbai"]]), JSON.stringify(afterRename));
  const childColsAfter = columns(CHILD);
  check("old column orphaned but still there", childColsAfter.includes("city") && childColsAfter.includes("town"), childColsAfter.join(","));
  check("old definition gone", !docFields(CHILD).some((f) => f.fieldname === "city"), docFields(CHILD).map((f) => f.fieldname).join(","));
  live = renamed.schema;

  console.log("\n=== Phase 5b: delete a field, re-add it, get the data back ===");
  site.reset();
  const removed = await syncCustomDocType(site.client, MODULE, config(live.filter((e) => e.name !== "full_name")), ORG);
  console.log("writes:", site.writes, "removes:", JSON.stringify(removed.removes), "error:", removed.error);
  check("field reported as dropped", removed.removes.includes("full_name"), JSON.stringify(removed.removes));
  check("definition removed", !docFields(PARENT).some((f) => f.fieldname === "full_name"));
  check("column survives the drop", columns(PARENT).includes("full_name"), columns(PARENT).join(","));

  site.reset();
  const restored = await syncCustomDocType(site.client, MODULE, config(live), ORG);
  console.log("adds:", JSON.stringify(restored.adds), "error:", restored.error);
  check("re-adding counts as an add", restored.adds.includes("full_name"), JSON.stringify(restored.adds));
  check("old value is back", one(`select full_name from \`tab${PARENT}\` where name='A1'`)[0][0] === "Dev");
  live = restored.schema;

  console.log("\n=== Phase 5c: reordering is detected and applied ===");
  site.reset();
  const moved = await syncCustomDocType(site.client, MODULE, config([live[0], live[2], live[1]]), ORG);
  console.log("writes:", site.writes, "status:", moved.status, "error:", moved.error);
  check("reorder triggers exactly one write", site.writes.length === 1 && moved.status === "published", `${site.writes.join(" | ")} -> ${moved.status}`);
  const orderNow = docFields(PARENT).map((f) => `${f.fieldname}@${f.idx}`).join(",");
  check("idx follows the builder", orderNow.includes("addresses@2") && orderNow.includes("full_name@3"), orderNow);
  live = moved.schema;

  console.log("\n=== Phase 5d: renaming the nested slot is refused, pin kept ===");
  site.reset();
  const refused = await syncCustomDocType(site.client, MODULE, config(mapEntries(live, (e) => (e.type === "table" ? { ...e, name: "places" } : e))), ORG);
  console.log("writes:", site.writes, "status:", refused.status, "error:", refused.error);
  check("publish fails with a clear reason", refused.status === "failed" && /cannot be renamed/.test(refused.error ?? ""), refused.error ?? "");
  check("child pin preserved on failure", refused.schema.find((e) => e.name === "places")?.childDoctype === CHILD, JSON.stringify(refused.schema.map((e) => [e.name, e.childDoctype])));
  check("no orphan child minted", !tableNames().includes(`tab${PARENT}-places`), tableNames().filter((t) => t.startsWith("tabprobe")).join(","));

  console.log("\n=== Phase 5e: retyping a field keeps the stored value readable ===");
  site.reset();
  const retyped = await syncCustomDocType(site.client, MODULE, config(mapEntries(live, (e) => (e.name === "full_name" ? { ...e, type: "number" } : e))), ORG);
  const fullName = docFields(PARENT).find((f) => f.fieldname === "full_name");
  console.log("writes:", site.writes, "retypes:", JSON.stringify(retyped.retypes), "error:", retyped.error);
  check("retype reported", retyped.retypes.some((r) => r.fieldname === "full_name" && r.from === "Data"), JSON.stringify(retyped.retypes));
  check("fieldtype changed in metadata", fullName?.fieldtype === "Float", fullName?.fieldtype ?? "");
  live = retyped.schema;

  console.log("\n=== Phase 7: naming budget ===");
  for (const name of [PARENT, CHILD]) {
    check(`${name} fits Frappe's limit`, name.length <= 61 && /^[A-Za-z][A-Za-z0-9 -]*$/.test(name), `${name.length} chars`);
  }
  const long = await syncCustomDocType(
    site.client,
    MODULE,
    config(
      [entry("f0", "code", "Code", "text", { required: true }), entry("t9", "service_history_lines", "Service History Lines", "table", { fields: [entry("d1", "when", "When", "date")] })],
      { erpnextDoctype: null, slug: "driver" }
    ),
    "probe-with-a-sentimentally-long-organisation-slug"
  ).catch((e) => ({ error: String(e), schema: [] as FieldSchema, status: "failed", children: [] }));
  const longChild = (long as { children?: { childDoctype: string }[] }).children?.[0]?.childDoctype ?? "";
  check("over-long child name is shortened, not rejected", longChild.length <= 61 && !!longChild, `${longChild} (${longChild.length}) ${long.error ?? ""}`);

  console.log("\n=== value written after the rename still reads back ===");
  const after = one(`select full_name from \`tab${PARENT}\` where name='A1'`);
  check("stored value survived the retype", after[0][0] === "Dev", after[0][0]);
  void live;
}

function teardown() {
  console.log("\n=== teardown ===");
  // Built from quoted lines rather than one template literal: the SQL needs backticks around
  // `tabModule Def`, which would end a template literal early. Prefixes are matched in Python
  // because a bound LIKE pattern gets its `%` escaped into a literal percent.
  const program = [
    'import frappe',
    'frappe.init(site="frontend", sites_path="sites")',
    'frappe.connect()',
    'frappe.set_user("Administrator")',
    'probe = ("probe", "zz-")',
    'rows = [(r[0], r[1]) for r in frappe.db.sql("select name, istable from tabDocType") if r[0].startswith(probe)]',
    'doctypes = [n for n, _ in sorted(rows, key=lambda r: -r[1])]',
    'for n in doctypes:',
    '    try:',
    '        frappe.delete_doc("DocType", n, force=1, ignore_permissions=True, delete_permanently=True)',
    '    except Exception as e:',
    '        print("doctype", n, repr(e))',
    'mods = [r[0] for r in frappe.db.sql("select name from `tabModule Def`") if r[0].startswith("probe")]',
    'for m in mods:',
    '    try:',
    '        frappe.delete_doc("Module Def", m, force=1, ignore_permissions=True, delete_permanently=True)',
    '    except Exception as e:',
    '        print("module", m, repr(e))',
    'frappe.db.commit()',
    'left = [r[0] for r in frappe.db.sql("show tables") if r[0].lower().startswith(("tabprobe", "tabzz"))]',
    'for t in left:',
    '    frappe.db.sql("drop table if exists `%s`" % t)',
    'frappe.db.commit()',
    'print("deleted doctypes:", doctypes)',
    'print("deleted modules:", mods)',
    'print("dropped tables:", left)',
    '',
  ].join("\n");
  console.log(python(program));
  const leftTables = tableNames().filter((t) => t.toLowerCase().startsWith("tabprobe") || t.toLowerCase().startsWith("tabzz"));
  const leftDoctypes = namesWith(["probe", "zz-"], "select name from tabDocType");
  const leftModules = namesWith(["probe"], "select name from `tabModule Def`");
  check("no orphan tables", leftTables.length === 0, leftTables.join(","));
  check("no orphan doctypes", leftDoctypes.length === 0, leftDoctypes.join(","));
  check("no orphan module def", leftModules.length === 0, leftModules.join(","));
}

const runOnly = process.argv[2] === "cleanup" ? Promise.resolve() : main();

runOnly
  .catch((err) => {
    console.error("live run threw:", err);
    failures += 1;
  })
  .then(teardown)
  .catch((e) => console.error("teardown failed:", e))
  .then(() => {
    console.log(failures === 0 ? "\nALL LIVE CHECKS PASSED" : `\n${failures} LIVE CHECK(S) FAILED`);
    process.exit(failures === 0 ? 0 : 1);
  });

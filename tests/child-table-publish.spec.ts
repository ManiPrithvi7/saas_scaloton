import { test, expect } from "@playwright/test";
import type { CustomDocType, CustomModule } from "@prisma/client";
import { syncCustomDocType } from "../src/lib/erpnext/doctype-sync";
import { childDoctypeName } from "../src/lib/erpnext/doctype-names";
import type { ERPNextClientInstance } from "../src/lib/erpnext/client-factory";
import type { FieldSchema, FieldSchemaEntry, FieldSchemaType } from "../src/types/custom-module";

type Row = Record<string, unknown>;

/** Stands in for the DocType + document endpoints the sync path uses, and echoes back what Frappe would store. */
class FakeSite {
  doctypes = new Map<string, Row>();
  moduleDefs = new Map<string, Row>();
  records = new Map<string, Row[]>();
  /** every DocType create/update, in order */
  writes: string[] = [];
  /** every frappe.client.get_list, so a child-table read can be checked for the doc it was projected off */
  rowReads: { doctype: string; target: string; fields: string[] }[] = [];

  setRecords(doctype: string, rows: Row[]) {
    this.records.set(doctype, rows);
  }

  client(): ERPNextClientInstance {
    const site = this;
    return {
      async list(doctype: string, params: { filters?: unknown[][]; fields?: string[]; limit_start?: number; limit_page_length?: number } = {}) {
        const eq = (key: string) => {
          const hit = (params.filters ?? []).find((f) => f[0] === key && f[1] === "=");
          return hit ? String(hit[2]) : undefined;
        };
        if (doctype === "DocType") {
          const wanted = eq("name");
          const rows = [...site.doctypes.values()].filter((d) => d.name === wanted).map((d) => ({ name: d.name }));
          return { data: rows, total: rows.length };
        }
        if (doctype === "Module Def") {
          const rows = [...site.moduleDefs.values()].filter((m) => m.module_name === eq("module_name"));
          return { data: rows, total: rows.length };
        }
        const all = site.records.get(doctype) ?? [];
        const filter = (params.filters ?? [])[0] as [string, string] | undefined;
        const pool = filter?.[1] === "is" ? all.filter((r) => r[filter[0]] !== undefined && r[filter[0]] !== null && r[filter[0]] !== "") : all;
        const start = params.limit_start ?? 0;
        const len = params.limit_page_length ?? pool.length;
        const wanted = params.fields ?? Object.keys(pool[0] ?? {});
        return { data: pool.slice(start, start + len).map((r) => Object.fromEntries(wanted.map((k) => [k, r[k]]))), total: pool.length };
      },
      async get(doctype: string, name: string) {
        const doc = site.doctypes.get(name);
        if (!doc) throw new Error(`no ${name}`);
        return { ...doc, fields: (doc.fields as Row[]).map((f) => ({ ...f })) };
      },
      async create(doctype: string, doc: Row) {
        if (doctype === "DocType") {
          site.writes.push(String(doc.name));
          site.doctypes.set(String(doc.name), seedStoredFields(doc));
        } else {
          site.moduleDefs.set(String(doc.module_name), doc);
        }
        return doc;
      },
      async update(doctype: string, name: string, doc: Row) {
        if (doctype === "DocType") {
          site.writes.push(String(name));
          site.doctypes.set(name, seedStoredFields({ ...site.doctypes.get(name), ...doc }));
        }
        return doc;
      },
      async postMethodPath(method: string, body: Record<string, unknown>) {
        if (method === "frappe.client.get_list") {
          const fields = (body.fields as string[]).map(String);
          const slot = fields[0].includes(".") ? fields[0].split(".")[0] : null;
          const queried = String(body.doctype);
          // Frappe resolves a `slot.column` projection against the Table field's own options.
          const target = slot
            ? String(((site.doctypes.get(queried)?.fields as Row[]) ?? []).find((f) => f.fieldname === slot)?.options ?? queried)
            : queried;
          site.rowReads.push({ doctype: queried, target, fields });
          const bare = (f: string) => (f.includes(".") ? f.split(".")[1] : f);
          const [column] = (JSON.parse(String(body.filters)) as [string, string, string][])[0];
          const key = bare(column);
          const pool = (site.records.get(target) ?? []).filter(
            (r) => r[key] !== undefined && r[key] !== null && r[key] !== ""
          );
          const start = (body.limit_start as number) ?? 0;
          const len = (body.limit_page_length as number) ?? pool.length;
          return pool.slice(start, start + len).map((r) => Object.fromEntries(fields.map((f) => [bare(f), r[bare(f)]])));
        }
        if (method !== "frappe.client.bulk_update") return null;
        for (const patch of JSON.parse(String(body.docs)) as (Row & { doctype: string; docname: string })[]) {
          const row = (site.records.get(patch.doctype) ?? []).find((r) => r.name === patch.docname);
          if (row) Object.assign(row, patch);
        }
        return { failed_docs: [] };
      },
      parseError(err: unknown) {
        const message = err instanceof Error ? err.message : String(err);
        return { status: message === "missing" ? 404 : 502, message };
      },
    } as unknown as ERPNextClientInstance;
  }
}

/** Frappe fills in column attributes we never send; the diff has to survive that. */
function seedStoredFields(doc: Row): Row {
  const fields = ((doc.fields as Row[]) ?? []).map((f) => ({
    ...f,
    reqd: f.reqd ? 1 : 0,
    in_list_view: f.in_list_view ? 1 : 0,
    read_only: 0,
    search_index: 0,
    unique: 0,
    hidden: 0,
  }));
  return { ...doc, fields };
}

const MODULE = { slug: "fleet" } as CustomModule;

function docType(fieldSchema: FieldSchema, extra: Partial<CustomDocType> = {}): CustomDocType {
  return {
    id: "dt1",
    slug: "driver",
    name: "Driver",
    isSubmittable: false,
    erpnextDoctype: null,
    fieldSchema,
    ...extra,
  } as CustomDocType;
}

function field(
  id: string,
  name: string,
  label: string,
  type: FieldSchemaType,
  extra: Partial<FieldSchemaEntry> = {}
): FieldSchemaEntry {
  return { id, name, label, type, ...extra };
}

const ADDRESSES = field("t1", "addresses", "Addresses", "table", {
  fields: [field("c1", "line1", "Line 1", "text", { required: true }), field("c2", "city", "City", "text")],
});

test.describe("child doctype naming", () => {
  test("is the parent name plus the field slug", () => {
    expect(childDoctypeName("acme-fleet-driver", "addresses")).toBe("acme-fleet-driver-addresses");
  });

  test("stays inside Frappe's 61 character limit", () => {
    const parent = `${"o".repeat(48)}-${"m".repeat(12)}`;
    const name = childDoctypeName(parent, "service_history_lines");
    expect(name.length).toBeLessThanOrEqual(61);
    expect(name).toMatch(/^[A-Za-z]/);
  });

  test("is stable across calls and unique per field", () => {
    const parent = "x".repeat(58);
    const a = childDoctypeName(parent, "addresses");
    expect(a).toBe(childDoctypeName(parent, "addresses"));
    expect(a).not.toBe(childDoctypeName(parent, "licenses"));
  });
});

test.describe("publish with a nested object", () => {
  const schema: FieldSchema = [
    field("f0", "code", "Code", "text", { required: true }),
    field("f1", "full_name", "Full Name", "text"),
    ADDRESSES,
  ];

  test("creates the child before the parent and pins its name", async () => {
    const site = new FakeSite();
    const result = await syncCustomDocType(site.client(), MODULE, docType(schema), "acme");

    expect(result.status).toBe("published");
    expect(site.writes).toEqual(["acme-driver-addresses", "acme-driver"]);

    const child = site.doctypes.get("acme-driver-addresses")!;
    expect(child).toMatchObject({ istable: 1, is_submittable: 0, custom: 1 });
    // DocPerm on a table is meaningless — Frappe empties self.permissions for istable — and a payload
    // that sent any would be silently dropped, so the sync does not send it.
    expect(child.permissions).toBeUndefined();
    expect(child.autoname).toBeUndefined();

    const parent = site.doctypes.get("acme-driver")!;
    expect(parent).toMatchObject({ autoname: "field:code", naming_rule: "By fieldname", istable: 0 });
    const table = (parent.fields as Row[]).find((f) => f.fieldname === "addresses");
    expect(table).toMatchObject({ fieldtype: "Table", options: "acme-driver-addresses" });
    // A Table is a no_value_field: it must not claim a column on the parent.
    expect((parent.fields as Row[]).some((f) => f.fieldname === "code")).toBe(true);

    expect(result.children).toEqual([{ childDoctype: "acme-driver-addresses", status: "created", adds: ["line1", "city"] }]);
    expect(result.schema.find((e) => e.name === "addresses")?.childDoctype).toBe("acme-driver-addresses");
    expect(result.schema.find((e) => e.name === "code")?.publishedName).toBe("code");
  });

  test("a republish with nothing changed writes nothing", async () => {
    const site = new FakeSite();
    const first = await syncCustomDocType(site.client(), MODULE, docType(schema), "acme");
    site.writes = [];

    const second = await syncCustomDocType(site.client(), MODULE, docType(first.schema), "acme");
    expect(second.status).toBe("unchanged");
    expect(site.writes).toEqual([]);
  });

  test("a child Frappe flagged in list view is still a no-op", async () => {
    const site = new FakeSite();
    await syncCustomDocType(site.client(), MODULE, docType(schema), "acme");
    // set_default_in_list_view marks mandatory fields itself; the child has no anchor to carry the flag.
    const child = site.doctypes.get("acme-driver-addresses")!;
    (child.fields as Row[]).find((f) => f.fieldname === "line1")!.in_list_view = 1;
    site.writes = [];

    const result = await syncCustomDocType(site.client(), MODULE, docType(schema), "acme");
    expect(result.status).toBe("unchanged");
    expect(site.writes).toEqual([]);
  });

  test("adds land on the same child DocType rather than a fresh one", async () => {
    const site = new FakeSite();
    const first = await syncCustomDocType(site.client(), MODULE, docType(schema), "acme");
    site.writes = [];

    const edited: FieldSchema = [
      ...first.schema.filter((e) => e.name !== "addresses"),
      {
        ...first.schema.find((e) => e.name === "addresses")!,
        fields: [...(first.schema.find((e) => e.name === "addresses")!.fields ?? []), field("c3", "pincode", "Pincode", "text")],
      },
    ];
    const second = await syncCustomDocType(site.client(), MODULE, docType(edited, { erpnextDoctype: "acme-driver" }), "acme");

    expect(second.status).toBe("published");
    expect(second.adds).toEqual([]);
    expect(second.children[0]).toEqual({ childDoctype: "acme-driver-addresses", status: "updated", adds: ["pincode"] });
    expect(site.writes.filter((w) => w === "acme-driver-addresses")).toHaveLength(1);
  });

  test("renaming a published field copies its values and leaves the old column behind", async () => {
    const site = new FakeSite();
    const first = await syncCustomDocType(site.client(), MODULE, docType(schema), "acme");
    site.setRecords("acme-driver", [{ name: "A1", code: "A1", full_name: "Dev" }]);
    site.setRecords("acme-driver-addresses", [
      { name: "r1", parent: "A1", parentfield: "addresses", line1: "1 High St", city: "Chennai" },
      { name: "r2", parent: "A1", parentfield: "addresses", line1: "2 Low St", city: "Mumbai" },
    ]);
    site.writes = [];

    const renamed: FieldSchema = first.schema.map((e) =>
      e.name === "addresses"
        ? { ...e, fields: e.fields!.map((c) => (c.name === "city" ? { ...c, name: "town" } : c)) }
        : e
    );
    const result = await syncCustomDocType(site.client(), MODULE, docType(renamed, { erpnextDoctype: "acme-driver" }), "acme");

    expect(result.renames).toEqual([]);
    expect(result.children[0].status).toBe("updated");
    expect(result.rowsCopied).toBe(2);
    // A child table read straight off its own name intermittently answers 403, so rows come projected
    // off the parent's Table field instead.
    expect(site.rowReads).toEqual([
      { doctype: "acme-driver", target: "acme-driver-addresses", fields: ["addresses.name", "addresses.city"] },
    ]);
    expect(site.records.get("acme-driver-addresses")).toEqual(
      expect.arrayContaining([expect.objectContaining({ name: "r1", city: "Chennai", town: "Chennai" })])
    );
    const childFields = (site.doctypes.get("acme-driver-addresses")!.fields as Row[]).map((f) => f.fieldname);
    expect(childFields).toContain("town");
    expect(childFields).not.toContain("city");
  });

  test("removing a field drops only its definition, and re-adding it restores the values", async () => {
    const site = new FakeSite();
    const first = await syncCustomDocType(site.client(), MODULE, docType(schema), "acme");
    site.setRecords("acme-driver", [{ name: "A1", code: "A1", full_name: "Dev" }]);
    site.writes = [];

    const trimmed: FieldSchema = first.schema.filter((e) => e.name !== "full_name");
    const removed = await syncCustomDocType(site.client(), MODULE, docType(trimmed, { erpnextDoctype: "acme-driver" }), "acme");
    expect(removed.removes).toEqual(["full_name"]);
    expect((site.doctypes.get("acme-driver")!.fields as Row[]).map((f) => f.fieldname)).not.toContain("full_name");

    const restored = await syncCustomDocType(
      site.client(),
      MODULE,
      docType(first.schema, { erpnextDoctype: "acme-driver" }),
      "acme"
    );
    expect(restored.adds).toContain("full_name");
    expect((site.doctypes.get("acme-driver")!.fields as Row[]).map((f) => f.fieldname)).toContain("full_name");
  });

  test("renaming the nested slot itself is refused", async () => {
    const site = new FakeSite();
    const first = await syncCustomDocType(site.client(), MODULE, docType(schema), "acme");

    const slotRename: FieldSchema = first.schema.map((e) => (e.name === "addresses" ? { ...e, name: "places" } : e));
    const result = await syncCustomDocType(site.client(), MODULE, docType(slotRename, { erpnextDoctype: "acme-driver" }), "acme");

    expect(result.status).toBe("failed");
    expect(result.error).toMatch(/cannot be renamed once published/);
    // The child was still created and pinned, so the next publish reuses it instead of minting an orphan.
    expect(result.schema.find((e) => e.name === "places")?.childDoctype).toBe("acme-driver-addresses");
  });

  test("keeps child pins when the parent write fails", async () => {
    const site = new FakeSite();
    const broken = site.client();
    const goodCreate = broken.create.bind(broken);
    broken.create = (async (doctype: string, doc: Row) => {
      if (doctype === "DocType" && doc.name === "acme-driver") throw new Error("boom");
      return goodCreate(doctype, doc);
    }) as typeof broken.create;

    const result = await syncCustomDocType(broken, MODULE, docType(schema), "acme");
    expect(result.status).toBe("failed");
    expect(result.error).toBe("boom");
    expect(result.schema.find((e) => e.name === "addresses")?.childDoctype).toBe("acme-driver-addresses");
    expect(site.doctypes.has("acme-driver-addresses")).toBe(true);
  });

  test("a vanished doc is recreated, a refused one is not", async () => {
    const seeded = new FakeSite();
    const first = await syncCustomDocType(seeded.client(), MODULE, docType(schema), "acme");

    // Update says the doc is gone: creating it instead is the whole point of the retry.
    const missing = seeded.client();
    missing.update = (async () => {
      throw new Error("missing");
    }) as typeof missing.update;
    const withExtra: FieldSchema = [...first.schema, field("f9", "extra", "Extra", "text")];
    const recreated = await syncCustomDocType(missing, MODULE, docType(withExtra, { erpnextDoctype: "acme-driver" }), "acme");
    expect(recreated.status).toBe("published");
    expect(recreated.adds).toEqual(["extra"]);

    // A refusal is not a vanished doc: retrying as a create would report the wrong failure.
    const refused = seeded.client();
    const goodCreate = refused.create.bind(refused);
    let creates = 0;
    refused.update = (async () => {
      throw new Error("PermissionError: cannot edit");
    }) as typeof refused.update;
    refused.create = (async (doctype: string, doc: Row) => {
      creates += 1;
      return goodCreate(doctype, doc);
    }) as typeof refused.create;
    const blocked = await syncCustomDocType(refused, MODULE, docType([...first.schema, field("f8", "other", "Other", "text")], { erpnextDoctype: "acme-driver" }), "acme");
    expect(blocked.status).toBe("failed");
    expect(blocked.error).toMatch(/cannot edit/);
    expect(creates).toBe(0);
  });
});

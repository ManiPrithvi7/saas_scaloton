/** Temp probe: can a child row be loaded at all without parent context? */
import { getServiceERPNextClient } from "../src/lib/erpnext/client-factory";

const client = getServiceERPNextClient();

async function show(label: string, run: () => Promise<unknown>) {
  try {
    const out = await run();
    console.log(`OK    ${label} — ${JSON.stringify(out).slice(0, 220)}`);
  } catch (e) {
    console.log(`ERR   ${label} — ${String((e as Error)?.message).slice(0, 220)}`);
  }
}

async function main() {
  const row = "chk07mfbpm"; // a real DocField row, parent "DocType State"
  await show("v1 frappe.client.get(DocField)", () =>
    client.postMethodPath("frappe.client.get", { doctype: "DocField", name: row })
  );
  await show("v1 frappe.client.get(DocField, parent)", () =>
    client.postMethodPath("frappe.client.get", { doctype: "DocField", name: row, parent: "DocType" })
  );
  await show("v2 GET document/DocField", () => client.get("DocField", row));
  await show("v1 get_list(DocField) without parent", () =>
    client.postMethodPath("frappe.client.get_list", {
      doctype: "DocField",
      fields: ["name", "parent"],
      filters: JSON.stringify([["name", "=", row]]),
      limit_page_length: 1,
    })
  );
  await show("v1 get_list(DocField) with parent", () =>
    client.postMethodPath("frappe.client.get_list", {
      doctype: "DocField",
      fields: ["name", "parent", "fieldname"],
      filters: JSON.stringify([["name", "=", row]]),
      limit_page_length: 1,
      parent: "DocType",
    })
  );
  const current = await client
    .postMethodPath<any[]>("frappe.client.get_list", {
      doctype: "DocField",
      fields: ["name", "idx"],
      filters: JSON.stringify([["name", "=", row]]),
      limit_page_length: 1,
      parent: "DocType",
    })
    .catch(() => []);
  console.log("idx read back:", JSON.stringify(current));
  if (!current.length) return console.log("skipping the write probe");

  try {
    const out = (await client.postMethodPath<{ failed_docs?: { exc: string }[] }>(
      "frappe.client.bulk_update",
      { docs: JSON.stringify([{ doctype: "DocField", docname: row, idx: current[0].idx }]) }
    )) ?? { failed_docs: [] };
    for (const f of out.failed_docs ?? []) {
      console.log(`bulk_update failed (${String(f.exc).split("\n").filter(Boolean).slice(-1)[0]?.slice(0, 200)})`);
    }
    console.log(`bulk_update: ${(out.failed_docs ?? []).length} of 1 failed`);
  } catch (e) {
    console.log(`ERR   bulk_update threw — ${String((e as Error)?.message).slice(0, 300)}`);
  }
}

main().catch((e) => console.log("threw:", e?.message ?? String(e)));

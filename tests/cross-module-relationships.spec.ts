import { test, expect } from "@playwright/test";
import { parseFieldSchema } from "../src/types/custom-module";
import { toErpField, validateFieldSchemaForPublish } from "../src/lib/erpnext/doctype-sync";
import {
  fetchFromGraph,
  parseLinkFilters,
  resolveLinkFilters,
} from "../src/lib/erpnext/relationships";

const RELATIONSHIP_SCHEMA = [
  { name: "party", label: "Party", type: "link", options: "Customer" },
  { name: "party_group", label: "Party Group", type: "text", fetchFrom: "party.customer_group" },
  {
    name: "addr",
    label: "Address",
    type: "link",
    options: "Address",
    linkFilters: [{ field: "party", targetField: "party_name" }],
  },
];

test.describe("custom module cross-module relationships", () => {
  test("parseFieldSchema keeps valid relationship keys and drops malformed ones", () => {
    const parsed = parseFieldSchema([
      { name: "party", label: "Party", type: "link", options: "Customer", fetchFrom: "  " },
      {
        name: "addr",
        label: "Address",
        type: "link",
        options: "Address",
        linkFilters: [{ field: " party ", targetField: "party_name" }, { field: 1 }, null, "x"],
      },
      { name: "ghost", label: "Ghost", type: "text", linkFilters: "nope", fetchFrom: 42 },
    ]);

    expect(parsed[0]?.fetchFrom).toBeUndefined();
    expect(parsed[1]?.linkFilters).toEqual([{ field: "party", targetField: "party_name" }]);
    expect(parsed[2]?.linkFilters).toBeUndefined();
    expect(parsed[2]?.fetchFrom).toBeUndefined();
  });

  test("existing schemas without relationship keys parse unchanged", () => {
    const legacy = [{ name: "notes", label: "Notes", type: "textarea", required: true }];
    expect(parseFieldSchema(legacy)[0]).toMatchObject({ name: "notes", label: "Notes", type: "textarea" });
    expect(validateFieldSchemaForPublish(legacy)).toEqual([]);
  });

  test("toErpField emits fetch_from with read_only", () => {
    const field = toErpField(RELATIONSHIP_SCHEMA[1] as never);
    expect(field.fetch_from).toBe("party.customer_group");
    expect(field.read_only).toBe(1);
    expect(field.reqd).toBe(0);
  });

  test("toErpField emits link_filters as Frappe JSON text", () => {
    const field = toErpField(RELATIONSHIP_SCHEMA[2] as never);
    expect(JSON.parse(field.link_filters ?? "null")).toEqual([
      ["Address", "party_name", "=", "eval:doc.party"],
    ]);
  });

  test("toErpField emits nothing for an empty filter list", () => {
    const field = toErpField({
      name: "addr",
      label: "Address",
      type: "link",
      options: "Address",
      linkFilters: [],
    } as never);
    expect(field.link_filters).toBeUndefined();
  });

  test("publish rejects a fetch_from that does not reference a link field", () => {
    expect(
      validateFieldSchemaForPublish([
        { name: "party", label: "Party", type: "text" },
        { name: "g", label: "G", type: "text", fetchFrom: "party.customer_group" },
      ]).join(" ")
    ).toMatch(/link field/);
    expect(
      validateFieldSchemaForPublish([{ name: "g", label: "G", type: "text", fetchFrom: "nope" }]).join(" ")
    ).toMatch(/fetch from/);
  });

  test("publish rejects a link filter naming an unknown field", () => {
    expect(
      validateFieldSchemaForPublish([
        {
          name: "addr",
          label: "Address",
          type: "link",
          options: "Address",
          linkFilters: [{ field: "missing", targetField: "party_name" }],
        },
      ]).join(" ")
    ).toMatch(/unknown field/);
  });

  test("publish accepts a coherent relationship schema", () => {
    expect(validateFieldSchemaForPublish(RELATIONSHIP_SCHEMA)).toEqual([]);
  });

  test("meta link_filters round-trips back to source/target pairs", () => {
    const metaField = {
      fieldname: "addr",
      fieldtype: "Link",
      options: "Address",
      link_filters: '[["Address","party_name","=","eval:doc.party"]]',
    };
    expect(parseLinkFilters(metaField)).toEqual([{ targetField: "party_name", sourceField: "party" }]);
    expect(parseLinkFilters({ fieldname: "x", fieldtype: "Link", link_filters: "not json" })).toEqual([]);
    expect(parseLinkFilters({ fieldname: "x", fieldtype: "Link" })).toEqual([]);
  });

  test("resolveLinkFilters passes only set sources as scalar equality", () => {
    const field = {
      fieldname: "addr",
      fieldtype: "Link",
      options: "Address",
      link_filters: '[["Address","party_name","=","eval:doc.party"]]',
    };
    expect(resolveLinkFilters(field, { party: "C-1" })).toEqual({ party_name: "C-1" });
    expect(resolveLinkFilters(field, { party: "" })).toBeUndefined();
    expect(resolveLinkFilters({ fieldname: "a", fieldtype: "Link" }, { party: "C-1" })).toBeUndefined();
  });

  test("fetchFromGraph groups every target under its source link", () => {
    const graph = fetchFromGraph([
      { fieldname: "party", fieldtype: "Link", options: "Customer" },
      { fieldname: "party_group", fieldtype: "Data", fetch_from: "party.customer_group" },
      { fieldname: "party_city", fieldtype: "Data", fetch_from: "party.city" },
    ]);
    expect(graph.get("party")).toEqual({
      linkDoctype: "Customer",
      bindings: [
        { local: "party_group", linked: "customer_group" },
        { local: "party_city", linked: "city" },
      ],
    });
  });
});

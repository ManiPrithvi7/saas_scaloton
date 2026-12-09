import { test, expect } from "@playwright/test";
import { linkTargetsFromMeta } from "../src/lib/erpnext/meta-link-targets";
import type { DocField } from "../src/types/erpnext-meta";

const label = (f: DocField) => f.label ?? f.fieldname;

test.describe("linkTargetsFromMeta", () => {
  test("groups Link fields by target", () => {
    const fields: DocField[] = [
      { fieldname: "company", fieldtype: "Link", label: "Company", options: "Company" },
      { fieldname: "default_price_list", fieldtype: "Link", label: "Price List", options: "Price List" },
      { fieldname: "customer_name", fieldtype: "Data", label: "Customer Name" },
    ];
    expect(linkTargetsFromMeta(fields, label)).toEqual([
      { doctype: "Company", via: ["Company"] },
      { doctype: "Price List", via: ["Price List"] },
    ]);
  });

  test("skips Dynamic-style selects and multi-option fields", () => {
    const fields: DocField[] = [
      { fieldname: "document_type", fieldtype: "Select", label: "Document", options: "Customer" },
      { fieldname: "uom", fieldtype: "Link", label: "UOM", options: "UOM\nItem" },
      { fieldname: "no_options", fieldtype: "Link", label: "Nothing" },
    ];
    expect(linkTargetsFromMeta(fields, label)).toEqual([]);
  });

  test("lists the most-referenced target first", () => {
    const fields: DocField[] = [
      { fieldname: "customer", fieldtype: "Link", label: "Customer", options: "Customer" },
      { fieldname: "lead", fieldtype: "Link", label: "Lead", options: "Opportunity" },
      { fieldname: "opportunity", fieldtype: "Link", label: "Opportunity", options: "Opportunity" },
    ];
    const targets = linkTargetsFromMeta(fields, label);
    expect(targets[0]?.doctype).toBe("Opportunity");
    expect(targets[0]?.via).toEqual(["Lead", "Opportunity"]);
  });
});

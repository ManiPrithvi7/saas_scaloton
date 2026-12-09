import { test, expect } from "@playwright/test";
import {
  applySectionOrder,
  extractSectionBreaks,
  groupFieldsIntoSections,
} from "../src/lib/erpnext/field-layout";
import type { DocField } from "../src/types/erpnext-meta";

const fields: DocField[] = [
  { fieldname: "name", fieldtype: "Data", label: "Name" },
  { fieldname: "sec_a", fieldtype: "Section Break", label: "Section A" },
  { fieldname: "field_a", fieldtype: "Data", label: "Field A" },
  { fieldname: "sec_b", fieldtype: "Section Break", label: "Section B" },
  { fieldname: "field_b", fieldtype: "Link", label: "Field B", options: "Customer Group" },
];

test.describe("field-layout section order", () => {
  test("extractSectionBreaks returns ids and labels", () => {
    expect(extractSectionBreaks(fields)).toEqual([
      { id: "sec_a", label: "Section A" },
      { id: "sec_b", label: "Section B" },
    ]);
  });

  test("applySectionOrder reorders sections by Section Break fieldname", () => {
    const sections = groupFieldsIntoSections(fields);
    const reordered = applySectionOrder(sections, ["sec_b", "sec_a"]);
    expect(reordered.map((s) => s.id)).toEqual([undefined, "sec_b", "sec_a"]);
    expect(reordered[1]?.label).toBe("Section B");
  });

  test("a leading section with no Section Break stays first, and unknown ids sink last", () => {
    const withTop: DocField[] = [
      { fieldname: "naming_series", fieldtype: "Data", label: "Series" },
      { fieldname: "sec_a", fieldtype: "Section Break", label: "Section A" },
      { fieldname: "field_a", fieldtype: "Data", label: "Field A" },
      { fieldname: "sec_b", fieldtype: "Section Break", label: "Section B" },
      { fieldname: "field_b", fieldtype: "Data", label: "Field B" },
    ];
    const sections = groupFieldsIntoSections(withTop);
    expect(sections.map((s) => s.id)).toEqual([undefined, "sec_a", "sec_b"]);

    // Only sec_b is ordered: the id-less group stays pinned first, sec_a sinks last.
    expect(applySectionOrder(sections, ["sec_b"]).map((s) => s.id)).toEqual([
      undefined,
      "sec_b",
      "sec_a",
    ]);
  });
});

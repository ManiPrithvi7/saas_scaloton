import { test, expect } from "@playwright/test";
import {
  defaultControlKind,
  defaultLinkTarget,
  isDefaultValueField,
} from "../src/lib/erpnext/default-value-controls";
import type { DocField } from "../src/types/erpnext-meta";

function field(partial: Partial<DocField> & { fieldname: string; fieldtype: string }): DocField {
  return partial;
}

test.describe("default value controls", () => {
  test("maps fieldtypes the way build-empty-doc types them", () => {
    expect(defaultControlKind(field({ fieldname: "a", fieldtype: "Link", options: "Currency" }))).toBe("link");
    expect(defaultControlKind(field({ fieldname: "b", fieldtype: "Select", options: "Yes\nNo" }))).toBe("select");
    expect(defaultControlKind(field({ fieldname: "c", fieldtype: "Check" }))).toBe("check");
    expect(defaultControlKind(field({ fieldname: "d", fieldtype: "Int" }))).toBe("number");
    expect(defaultControlKind(field({ fieldname: "e", fieldtype: "Currency" }))).toBe("number");
    expect(defaultControlKind(field({ fieldname: "f", fieldtype: "Date" }))).toBe("date");
    expect(defaultControlKind(field({ fieldname: "g", fieldtype: "Datetime" }))).toBe("datetime");
    expect(defaultControlKind(field({ fieldname: "h", fieldtype: "Time" }))).toBe("time");
    expect(defaultControlKind(field({ fieldname: "i", fieldtype: "Text" }))).toBe("textarea");
    expect(defaultControlKind(field({ fieldname: "j", fieldtype: "Data" }))).toBe("text");
  });

  test("a Select whose options name a DocType is dynamic, so it gets no row", () => {
    const dynamic = field({ fieldname: "document_type", fieldtype: "Select", options: "Customer" });
    expect(defaultControlKind(dynamic)).toBe("dynamic");
    expect(isDefaultValueField(dynamic)).toBe(false);
  });

  test("containers and child tables are excluded", () => {
    for (const type of ["Section Break", "Table", "Attach", "JSON", "Dynamic Link"]) {
      const f = field({ fieldname: "x", fieldtype: type });
      expect(defaultControlKind(f)).toBe("excluded");
      expect(isDefaultValueField(f)).toBe(false);
    }
  });

  test("defaultLinkTarget reads the Link options verbatim", () => {
    expect(
      defaultLinkTarget(field({ fieldname: "customer_group", fieldtype: "Link", options: "Customer Group" }))
    ).toBe("Customer Group");
    expect(defaultLinkTarget(field({ fieldname: "name", fieldtype: "Data" }))).toBeNull();
  });
});

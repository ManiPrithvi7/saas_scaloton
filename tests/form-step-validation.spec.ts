import { test, expect } from "@playwright/test";
import {
  collectTabFields,
  collectVisibleTabFields,
  isFieldRequired,
  isFieldVisible,
  tabHasVisibleFields,
  validateTabStep,
} from "../src/lib/erpnext/form-step-validation";
import type { TabGroup } from "../src/lib/erpnext/field-layout";
import type { DocField, ErpDocument } from "../src/types/erpnext-meta";

const tab: TabGroup = {
  label: "Details",
  sections: [
    {
      id: "sec_a",
      label: "Section A",
      left: [
        { fieldname: "customer_type", fieldtype: "Select", label: "Customer Type", reqd: 1 },
        {
          fieldname: "tax_id",
          fieldtype: "Data",
          label: "Tax ID",
          depends_on: "eval:doc.customer_type=='Company'",
        },
      ],
      right: [{ fieldname: "customer_name", fieldtype: "Data", label: "Customer Name", reqd: 1 }],
    },
  ],
};

test.describe("form-step-validation", () => {
  test("collectTabFields flattens section columns", () => {
    const fields = collectTabFields(tab);
    expect(fields.map((f) => f.fieldname)).toEqual(["customer_type", "tax_id", "customer_name"]);
  });

  test("isFieldVisible respects hidden and depends_on", () => {
    const doc: ErpDocument = { customer_type: "Individual" };
    const taxField = tab.sections[0]!.left[1]!;
    expect(isFieldVisible(tab.sections[0]!.left[0]!, doc)).toBe(true);
    expect(isFieldVisible(taxField, doc)).toBe(false);

    const companyDoc: ErpDocument = { customer_type: "Company" };
    expect(isFieldVisible(taxField, companyDoc)).toBe(true);

    const hidden: DocField = { fieldname: "x", fieldtype: "Data", hidden: 1 };
    expect(isFieldVisible(hidden, doc)).toBe(false);
  });

  test("isFieldRequired only when visible and reqd", () => {
    const doc: ErpDocument = { customer_type: "Individual" };
    expect(isFieldRequired(tab.sections[0]!.left[0]!, doc)).toBe(true);
    expect(isFieldRequired(tab.sections[0]!.left[1]!, doc)).toBe(false);
  });

  test("collectVisibleTabFields filters hidden-by-depends_on", () => {
    const doc: ErpDocument = { customer_type: "Individual" };
    expect(collectVisibleTabFields(tab, doc).map((f) => f.fieldname)).toEqual([
      "customer_type",
      "customer_name",
    ]);
  });

  test("tabHasVisibleFields is false when all fields hidden", () => {
    const emptyTab: TabGroup = {
      label: "Empty",
      sections: [
        {
          left: [
            {
              fieldname: "tax_id",
              fieldtype: "Data",
              depends_on: "eval:doc.customer_type=='Company'",
            },
          ],
          right: [],
        },
      ],
    };
    expect(tabHasVisibleFields(emptyTab, { customer_type: "Individual" })).toBe(false);
  });

  test("validateTabStep returns errors for missing required fields", () => {
    const doc: ErpDocument = { customer_type: "Company" };
    const { valid, fieldErrors } = validateTabStep({
      doctype: "Customer",
      doc,
      tabFields: collectTabFields(tab),
    });
    expect(valid).toBe(false);
    expect(fieldErrors.customer_name).toBe("Customer Name is required");
  });

  test("validateTabStep passes when required fields filled", () => {
    const doc: ErpDocument = {
      customer_type: "Company",
      customer_name: "Acme Corp",
    };
    const { valid, fieldErrors } = validateTabStep({
      doctype: "Customer",
      doc,
      tabFields: collectTabFields(tab),
    });
    expect(valid).toBe(true);
    expect(fieldErrors).toEqual({});
  });
});

import { test, expect } from "@playwright/test";
import { collectChildTableTargets } from "../src/lib/erpnext/doctype-meta-access";
import type { DocField } from "../src/types/erpnext-meta";

test.describe("doctype-meta-access child tables", () => {
  test("collectChildTableTargets reads Table field options", () => {
    const fields: DocField[] = [
      { fieldname: "credit_limits", fieldtype: "Table", options: "Customer Credit Limit" },
      { fieldname: "accounts", fieldtype: "Table", options: "Party Account\nAccounts" },
      { fieldname: "name", fieldtype: "Data" },
    ];
    expect([...collectChildTableTargets(fields)].sort()).toEqual([
      "Customer Credit Limit",
      "Party Account",
    ]);
  });
});

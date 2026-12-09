import { test, expect } from "@playwright/test";
import { signUp } from "./helpers/sign-up";
import { UX_TERMS, entityCount, entityDisplayName, fieldDisplayName, humanizeFieldName } from "../src/lib/ux/terms";

const FRAPPE_FIELDTYPES = [
  "Data",
  "Link",
  "Select",
  "Currency",
  "Date",
  "Check",
  "Small Text",
  "Text",
  "Int",
  "Float",
  "Section Break",
  "Column Break",
];

/** Snake_case identifiers and Frappe field types are what this sweep removes. */
const SNAKE_CASE = /[a-z]+_[a-z]+/;

test.describe("plain-language wording rules", () => {
  test("humanizeFieldName expands fieldnames without leaking internals", () => {
    expect(humanizeFieldName("customer_name")).toBe("Customer Name");
    expect(humanizeFieldName("gst_rate")).toBe("GST Rate");
    expect(humanizeFieldName("po_no")).toBe("PO No");
    expect(humanizeFieldName("is_stock_item")).toBe("Is Stock Item");
    expect(humanizeFieldName("qty")).toBe("Qty");
  });

  test("fieldDisplayName prefers overrides, then ERP labels, then the fieldname", () => {
    expect(fieldDisplayName({ fieldname: "naming_series" })).toBe("Reference Format");
    expect(fieldDisplayName({ fieldname: "docstatus" })).toBe("Status");
    expect(fieldDisplayName({ fieldname: "customer_name", label: "Customer" })).toBe("Customer");
    expect(fieldDisplayName({ fieldname: "customer_name", label: "  " })).toBe("Customer Name");
  });

  test("entityDisplayName hides the org prefix on custom names", () => {
    expect(entityDisplayName("Sales Invoice")).toBe("Sales Invoice");
    expect(entityDisplayName("acme-warranty-claim")).toBe("Acme Warranty Claim");
  });

  test("entityCount pluralizes", () => {
    expect(entityCount(1)).toBe("1 entity");
    expect(entityCount(7)).toBe("7 entities");
  });
});

test.describe("plain-language UI", () => {
  // Each of these signs up a fresh org, which can stall on a cold Neon connection.
  test.slow();

  test("list columns are human words", async ({ page }) => {
    await signUp(page);
    await page.goto("/dashboard/sales/customer");

    const headers = await page.locator("table thead th").allInnerTexts();
    expect(headers.length).toBeGreaterThan(0);
    for (const header of headers) {
      const text = header.trim();
      expect(SNAKE_CASE.test(text), `column header "${text}" is a raw fieldname`).toBe(false);
      expect(FRAPPE_FIELDTYPES, `column header "${text}" is a Frappe type`).not.toContain(text);
    }
  });

  test("entity config uses the shared vocabulary", async ({ page }) => {
    await signUp(page);
    await page.goto("/dashboard/settings/modules/sales");
    await page.getByRole("link", { name: UX_TERMS.configure }).first().click();

    for (const term of [UX_TERMS.tableColumns, UX_TERMS.formLayout, UX_TERMS.defaults]) {
      await expect(page.getByText(term, { exact: true }).first()).toBeVisible();
    }
  });

  test("create form labels and placeholders are human words", async ({ page }) => {
    await signUp(page);
    await page.goto("/dashboard/sales/customer/new");

    const labels = await page.locator("main label").allInnerTexts();
    expect(labels.length).toBeGreaterThan(0);
    for (const label of labels) {
      const text = label.replace(/[*ⓘ]/g, "").trim();
      expect(SNAKE_CASE.test(text), `field label "${text}" is a raw fieldname`).toBe(false);
      expect(FRAPPE_FIELDTYPES, `field label "${text}" is a Frappe type`).not.toContain(text);
    }

    const placeholders = await page
      .locator("main input, main textarea")
      .evaluateAll((els) => els.map((el) => (el as HTMLInputElement).placeholder).filter(Boolean));
    for (const placeholder of placeholders) {
      expect(FRAPPE_FIELDTYPES, `placeholder "${placeholder}" is a Frappe type`).not.toContain(placeholder);
    }
  });
});

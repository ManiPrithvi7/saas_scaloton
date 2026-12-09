import { test, expect } from "@playwright/test";
import { buildRegistryFromRows } from "../src/lib/erpnext/module-registry";
import { mergeCustomModulesIntoRegistry } from "../src/lib/erpnext/merge-custom-registry";
import type { CustomModuleWithDoctypes } from "../src/lib/modules/custom-modules";
import { validateFieldSchemaForPublish } from "../src/lib/erpnext/doctype-sync";

test.describe("merge custom modules into registry", () => {
  test("appends custom module with published doctypes", () => {
    const base = buildRegistryFromRows([{ name: "Customer", module: "Selling" }], {
      Customer: true,
    });

    const customModules: CustomModuleWithDoctypes[] = [
      {
        id: "cm1",
        orgId: "org_default",
        name: "Quality Control",
        slug: "quality-control",
        description: null,
        icon: "Shield",
        color: null,
        order: 0,
        isActive: true,
        createdBy: null,
        publishedAt: new Date(),
        createdAt: new Date(),
        updatedAt: new Date(),
        doctypes: [
          {
            id: "dt1",
            moduleId: "cm1",
            name: "Quality Inspection",
            slug: "quality-inspection",
            description: null,
            isActive: true,
            isSubmittable: false,
            erpnextDoctype: "Quality Inspection",
            fieldSchema: [],
            publishedAt: new Date(),
            createdAt: new Date(),
            updatedAt: new Date(),
          },
        ],
      },
    ];

    const merged = mergeCustomModulesIntoRegistry(base, customModules);
    const mod = merged.modules.find((m) => m.slug === "quality-control");
    expect(mod).toBeTruthy();
    expect(mod!.isCustom).toBe(true);
    expect(mod!.doctypes.some((d) => d.name === "Quality Inspection")).toBe(true);
    expect(merged.allDoctypeNames).toContain("Quality Inspection");
  });

  test("does not duplicate core hub slugs", () => {
    const base = buildRegistryFromRows([], {});
    const customModules: CustomModuleWithDoctypes[] = [
      {
        id: "cm2",
        orgId: "org_default",
        name: "Sales Override",
        slug: "sales",
        description: null,
        icon: null,
        color: null,
        order: 0,
        isActive: true,
        createdBy: null,
        publishedAt: new Date(),
        createdAt: new Date(),
        updatedAt: new Date(),
        doctypes: [
          {
            id: "dt2",
            moduleId: "cm2",
            name: "Custom Sales Doc",
            slug: "custom-sales-doc",
            description: null,
            isActive: true,
            isSubmittable: false,
            erpnextDoctype: "Custom Sales Doc",
            fieldSchema: [],
            publishedAt: new Date(),
            createdAt: new Date(),
            updatedAt: new Date(),
          },
        ],
      },
    ];

    const merged = mergeCustomModulesIntoRegistry(base, customModules);
    const salesModules = merged.modules.filter((m) => m.slug === "sales");
    expect(salesModules.length).toBeLessThanOrEqual(1);
  });
});

test.describe("doctype sync validation", () => {
  const joined = (schema: unknown) => validateFieldSchemaForPublish(schema).join(" ");

  test("rejects empty field schema", () => {
    expect(joined([])).toMatch(/at least one field/i);
  });

  test("requires options for select fields", () => {
    expect(joined([{ id: "a", name: "status", label: "Status", type: "select" }])).toMatch(/options/i);
  });

  test("accepts valid schema", () => {
    expect(
      validateFieldSchemaForPublish([
        { id: "a", name: "item", label: "Item", type: "link", options: "Item", required: true },
      ])
    ).toEqual([]);
  });

  test("rejects fieldnames ERPNext owns", () => {
    expect(joined([{ id: "a", name: "name", label: "Name", type: "text" }])).toMatch(/reserves/i);
  });

  test("requires a nested object to have fields", () => {
    expect(
      joined([{ id: "a", name: "addresses", label: "Addresses", type: "table", fields: [] }])
    ).toMatch(/at least one field/i);
  });

  test("keeps nesting one level deep", () => {
    // parseFieldSchema drops a table inside a table, which leaves the outer object empty and so unpublishable.
    expect(
      joined([
        {
          id: "a",
          name: "addresses",
          label: "Addresses",
          type: "table",
          fields: [{ id: "b", name: "lines", label: "Lines", type: "table", fields: [{ id: "c", name: "x", label: "X", type: "text" }] }],
        },
      ])
    ).toMatch(/at least one field/i);
  });

  // Frappe v16 rejects these DocField fieldnames with HTTP 417 InvalidFieldNameError,
  // which leaves a half-built DocType on the site.
  for (const reserved of ["name", "owner", "docstatus", "modified", "creation", "doctype"]) {
    test(`rejects the reserved fieldname ${reserved}`, () => {
      expect(
        validateFieldSchemaForPublish([{ name: reserved, label: "Custom", type: "text" }])
      ).toMatch(/reserved/i);
    });
  }

  test("rejects reserved fieldnames regardless of casing", () => {
    expect(
      validateFieldSchemaForPublish([{ name: "DocStatus", label: "Status", type: "text" }])
    ).toMatch(/reserved/i);
  });
});

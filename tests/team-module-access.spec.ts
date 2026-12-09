import { test, expect } from "@playwright/test";
import { filterHubsByAccess, filterRegistryByAccess, parseModuleAccess } from "../src/lib/team/module-access";
import {
  buildRegistryFromRows,
  isDoctypePermitted,
  type ModuleRegistry,
} from "../src/lib/erpnext/module-registry";

test.describe("team module access", () => {
  test("parseModuleAccess null vs array", () => {
    expect(parseModuleAccess(null)).toBe(null);
    expect(parseModuleAccess(["sales", "crm"])).toEqual(["sales", "crm"]);
  });

  test("filterHubsByAccess with restriction", () => {
    const hubs = [
      { slug: "sales", label: "Sales" },
      { slug: "crm", label: "CRM" },
    ];
    const filtered = filterHubsByAccess(hubs, ["sales"]);
    expect(filtered.map((h) => h.slug)).toEqual(["sales"]);
  });

  test("null moduleAccess allows all hubs", () => {
    const hubs = [{ slug: "sales", label: "Sales" }];
    expect(filterHubsByAccess(hubs, null)).toHaveLength(1);
  });

  test("filterRegistryByAccess", () => {
    const registry = buildRegistryFromRows([{ name: "Customer", module: "Selling" }], {
      Customer: true,
    });
    registry.modules.push({
      name: "CRM",
      label: "CRM",
      slug: "crm",
      doctypes: [],
    });
    const filtered = filterRegistryByAccess(registry, ["crm"]);
    expect(filtered.modules.every((m) => m.slug === "crm")).toBe(true);
  });
});

/**
 * "User" models the framework-module doctypes assembleRegistry keeps in
 * allDoctypeNames without ever giving them a hub - the exact entries that
 * survived the old modules-only filter.
 */
function registryFixture(): ModuleRegistry {
  return {
    modules: [
      {
        name: "Selling",
        label: "Selling",
        slug: "selling",
        doctypes: [{ name: "Customer", label: "Customer", slug: "customer" }],
      },
      {
        name: "Stock",
        label: "Stock",
        slug: "stock",
        doctypes: [{ name: "Item", label: "Item", slug: "item" }],
      },
    ],
    uncategorized: [{ name: "Orphan DocType", label: "Orphan DocType", slug: "orphan-doctype" }],
    lookupHelpers: [{ name: "Company", label: "Company", slug: "company" }],
    allDoctypeNames: ["Customer", "Item", "Orphan DocType", "User", "Company"],
    generatedAt: new Date().toISOString(),
  };
}

test.describe("module access actually denies", () => {
  test("restricting modules prunes allDoctypeNames too", () => {
    const filtered = filterRegistryByAccess(registryFixture(), ["selling"]);
    expect(filtered.allDoctypeNames).toContain("Customer");
    expect(filtered.allDoctypeNames).not.toContain("Item");
    expect(filtered.allDoctypeNames).not.toContain("User");
    expect(filtered.allDoctypeNames).not.toContain("Orphan DocType");
    expect(filtered.uncategorized).toEqual([]);
  });

  test("isDoctypePermitted rejects a doctype from a filtered-out hub", () => {
    const filtered = filterRegistryByAccess(registryFixture(), ["selling"]);
    expect(isDoctypePermitted(filtered, "Customer")).toBe(true);
    expect(isDoctypePermitted(filtered, "Item")).toBe(false);
    expect(isDoctypePermitted(filtered, "User")).toBe(false);
  });

  test("lookup helpers survive every restriction", () => {
    const filtered = filterRegistryByAccess(registryFixture(), ["selling"]);
    expect(isDoctypePermitted(filtered, "Company")).toBe(true);
    expect(isDoctypePermitted(filtered, "Price List")).toBe(true);
  });

  test("allowing the other hub keeps the uncategorized bucket readable", () => {
    const filtered = filterRegistryByAccess(registryFixture(), ["other"]);
    expect(filtered.uncategorized.map((d) => d.name)).toEqual(["Orphan DocType"]);
    expect(filtered.allDoctypeNames).toContain("Orphan DocType");
    expect(filtered.allDoctypeNames).not.toContain("Customer");
  });

  test("no restriction returns the registry untouched", () => {
    const registry = registryFixture();
    expect(filterRegistryByAccess(registry, null)).toBe(registry);
    expect(filterRegistryByAccess(registry, [])).toBe(registry);
  });

  test("the degraded marker survives a restriction", () => {
    const registry = { ...registryFixture(), degraded: true };
    expect(filterRegistryByAccess(registry, ["selling"]).degraded).toBe(true);
  });
});

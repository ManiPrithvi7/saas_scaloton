import { test, expect } from "@playwright/test";
import {
  ErpTransientError,
  MissingErpnextCredentialsError,
} from "../src/lib/erpnext/client-factory";
import { SecretDecryptError } from "../src/lib/users/crypto";
import { CORE_DOC_ROUTES, EXCLUDED_REGISTRY_DOCTYPES } from "../src/lib/erpnext/core-doc-routes";
import {
  buildRegistryFromRows,
  emptyRegistry,
  isDoctypePermitted,
  isErpIdentityError,
} from "../src/lib/erpnext/module-registry";

test.describe("module registry builder", () => {
  test("excludes DocType, User, child tables from registry", () => {
    const rows = [
      { name: "DocType", module: "Core" },
      { name: "User", module: "Core" },
      { name: "Sales Order Item", module: "Selling" },
      { name: "Sales Order", module: "Selling" },
      { name: "Customer", module: "Selling" },
    ];

    const registry = buildRegistryFromRows(rows, {
      "Sales Order": true,
      Customer: true,
    });

    const allNames = [
      ...registry.modules.flatMap((m) => m.doctypes.map((d) => d.name)),
      ...registry.uncategorized.map((d) => d.name),
    ];

    expect(allNames).not.toContain("DocType");
    expect(allNames).not.toContain("User");
    expect(allNames).not.toContain("Sales Order Item");
    expect(EXCLUDED_REGISTRY_DOCTYPES.has("DocType")).toBe(true);
    expect(EXCLUDED_REGISTRY_DOCTYPES.has("User")).toBe(true);
  });

  test("permission filtering excludes unreadable DocTypes", () => {
    const rows = [
      { name: "Sales Order", module: "Selling" },
      { name: "Secret Doc", module: "Custom" },
    ];

    const registry = buildRegistryFromRows(rows, {
      "Sales Order": true,
      "Secret Doc": false,
    });

    const allNames = [
      ...registry.modules.flatMap((m) => m.doctypes.map((d) => d.name)),
      ...registry.uncategorized.map((d) => d.name),
    ];

    expect(allNames).toContain("Sales Order");
    expect(allNames).not.toContain("Secret Doc");
  });

  test("core DocTypes land under correct module slugs", () => {
    const rows = CORE_DOC_ROUTES.map((r) => ({ name: r.doctype, module: r.erpModule }));
    const permissions = Object.fromEntries(CORE_DOC_ROUTES.map((r) => [r.doctype, true]));

    const registry = buildRegistryFromRows(rows, permissions);

    for (const route of CORE_DOC_ROUTES) {
      const mod = registry.modules.find((m) => m.slug === route.moduleSlug);
      expect(mod, `${route.doctype} module ${route.moduleSlug}`).toBeTruthy();
      expect(mod!.doctypes.some((d) => d.slug === route.doctypeSlug)).toBe(true);
    }
  });

  test("discovered business module creates its own hub (not custom)", () => {
    const rows = [
      { name: "Employee", module: "HR" },
      { name: "Work Order", module: "Manufacturing" },
    ];
    const registry = buildRegistryFromRows(rows, {
      Employee: true,
      "Work Order": true,
    });

    const hr = registry.modules.find((m) => m.slug === "hr");
    expect(hr, "hr hub").toBeTruthy();
    expect(hr!.label).toBe("Human Resources"); // from MODULE_HUB_META
    expect(hr!.isCustom).toBe(false);
    expect(hr!.doctypes.some((d) => d.name === "Employee")).toBe(true);

    const mfg = registry.modules.find((m) => m.slug === "manufacturing");
    expect(mfg, "manufacturing hub").toBeTruthy();
    expect(mfg!.doctypes.some((d) => d.name === "Work Order")).toBe(true);

    expect(registry.uncategorized.map((d) => d.name)).not.toContain("Employee");
  });

  test("framework modules are hidden from nav but stay in allDoctypeNames", () => {
    const rows = [
      { name: "Email Account", module: "Email" },
      { name: "Sales Order", module: "Selling" },
    ];
    const registry = buildRegistryFromRows(rows, {
      "Email Account": true,
      "Sales Order": true,
    });

    const navNames = [
      ...registry.modules.flatMap((m) => m.doctypes.map((d) => d.name)),
      ...registry.uncategorized.map((d) => d.name),
    ];
    expect(navNames).not.toContain("Email Account"); // suppressed from sidebar
    expect(registry.allDoctypeNames).toContain("Email Account"); // still readable / link-search
    expect(navNames).toContain("Sales Order");
  });

  test("module-less DocTypes land in the uncategorized 'Other' bucket", () => {
    const rows = [{ name: "Floating Doc", module: "" }];
    const registry = buildRegistryFromRows(rows, { "Floating Doc": true });
    expect(registry.uncategorized.map((d) => d.name)).toContain("Floating Doc");
  });

  test("a module literally named 'Other' never hijacks the reserved slug", () => {
    const rows = [{ name: "Misc Doc", module: "Other" }];
    const registry = buildRegistryFromRows(rows, { "Misc Doc": true });
    const slugs = registry.modules.map((m) => m.slug);
    expect(slugs).not.toContain("other");
    expect(slugs.some((s) => s.startsWith("other-"))).toBe(true);
  });

  test("lookup helpers are separate from modules array", () => {
    const registry = buildRegistryFromRows([], {});
    expect(registry.lookupHelpers.map((h) => h.name)).toEqual([
      "Company",
      "Currency",
      "UOM",
      "Price List",
    ]);
    const moduleNames = registry.modules.flatMap((m) => m.doctypes.map((d) => d.name));
    expect(moduleNames).not.toContain("Company");
    expect(registry.allDoctypeNames).toContain("Company");
  });

  test("a missing identity is a page state; a failure to ask is not", () => {
    expect(isErpIdentityError(new MissingErpnextCredentialsError("user-x"))).toBe(true);
    expect(isErpIdentityError(new SecretDecryptError())).toBe(true);
    expect(isErpIdentityError(new ErpTransientError("no answer", null))).toBe(false);
    expect(isErpIdentityError(new Error("Database is unreachable"))).toBe(false);
  });

  test("an empty registry admits nothing and is not labelled an outage", () => {
    const registry = emptyRegistry();
    expect(registry.degraded).toBeUndefined();
    expect(isDoctypePermitted(registry, "Sales Order")).toBe(false);
  });
});

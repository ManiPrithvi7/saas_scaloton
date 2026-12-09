import { test, expect } from "@playwright/test";
import {
  canManageMember,
  canManageRole,
  computeManagedRoleDiff,
  mapFlowRoleToErpnextRoles,
} from "../src/lib/team/roles";

test.describe("team roles", () => {
  test("canManageMember hierarchy", () => {
    expect(canManageMember("org_admin", "manager")).toBe(true);
    expect(canManageMember("org_admin", "member")).toBe(true);
    expect(canManageMember("manager", "member")).toBe(true);
    expect(canManageMember("manager", "org_admin")).toBe(false);
    expect(canManageMember("member", "member")).toBe(false);
  });

  test("canManageRole", () => {
    expect(canManageRole("org_admin", "manager")).toBe(true);
    expect(canManageRole("manager", "member")).toBe(true);
    expect(canManageRole("manager", "org_admin")).toBe(false);
  });

  test("org_admin maps to the scoped Company Admin profile, never System Manager", () => {
    const roles = mapFlowRoleToErpnextRoles("org_admin").map((r) => r.role);
    expect(roles).toEqual([
      "Company Admin",
      "Sales Master Manager",
      "Purchase Master Manager",
      "Stock Manager",
      "Accounts Manager",
    ]);
    expect(roles).not.toContain("System Manager");
  });

  test("manager and member keep their module roles", () => {
    expect(mapFlowRoleToErpnextRoles("manager").map((r) => r.role)).toEqual([
      "Sales Manager",
      "Purchase Manager",
      "Stock Manager",
      "Accounts Manager",
    ]);
    expect(mapFlowRoleToErpnextRoles("member").map((r) => r.role)).toEqual([
      "Sales User",
      "Purchase User",
      "Stock User",
      "Accounts User",
    ]);
  });
});

test.describe("managed role diff", () => {
  test("downgrading strips managed roles but preserves unmanaged roles", () => {
    const current = [
      "System Manager", // platform/unmanaged; must survive
      "Custom Auditor", // external app role; must survive
      "Company Admin",
      "Sales Master Manager",
      "Purchase Master Manager",
      "Stock Manager",
      "Accounts Manager",
    ];
    const desired = mapFlowRoleToErpnextRoles("member").map((r) => r.role);

    const diff = computeManagedRoleDiff(current, desired);

    expect(diff.removed.sort()).toEqual(
      [
        "Company Admin",
        "Sales Master Manager",
        "Purchase Master Manager",
        "Stock Manager",
        "Accounts Manager",
      ].sort()
    );
    expect(diff.next).toContain("System Manager");
    expect(diff.next).toContain("Custom Auditor");
    expect(diff.next).toEqual(
      expect.arrayContaining(["Sales User", "Purchase User", "Stock User", "Accounts User"])
    );
  });

  test("org_admin -> manager removes the Company Admin profile", () => {
    const orgAdmin = mapFlowRoleToErpnextRoles("org_admin").map((r) => r.role);
    const manager = mapFlowRoleToErpnextRoles("manager").map((r) => r.role);

    const diff = computeManagedRoleDiff(orgAdmin, manager);

    expect(diff.removed.sort()).toEqual(
      ["Company Admin", "Sales Master Manager", "Purchase Master Manager"].sort()
    );
    expect(diff.next).not.toContain("Company Admin");
    expect(diff.next).toContain("Sales Manager");
  });

  test("no change reports no additions or removals", () => {
    const desired = mapFlowRoleToErpnextRoles("manager").map((r) => r.role);
    const diff = computeManagedRoleDiff([...desired, "System Manager"], desired);
    expect(diff.added).toEqual([]);
    expect(diff.removed).toEqual([]);
    expect(diff.next).toContain("System Manager");
  });
});

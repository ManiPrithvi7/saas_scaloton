import { test, expect } from "@playwright/test";
import {
  computeManagedRoleDiff,
  mapFlowRoleToErpnextRoles,
} from "../src/lib/team/roles";
import { isPlatformAdminIdentity } from "../src/lib/auth/platform-admin";

test.describe("erpnext role mapping", () => {
  test("org_admin maps to the scoped Company Admin profile", () => {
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

  test("member maps to sales/stock user roles", () => {
    const user = mapFlowRoleToErpnextRoles("member");
    expect(user.some((r) => r.role.includes("User"))).toBe(true);
  });
});

test.describe("role downgrade synchronization", () => {
  test("org_admin -> manager strips managed tenant-admin roles", () => {
    const current = mapFlowRoleToErpnextRoles("org_admin").map((r) => r.role);
    const desired = mapFlowRoleToErpnextRoles("manager").map((r) => r.role);
    const diff = computeManagedRoleDiff(current, desired);

    expect(diff.removed.sort()).toEqual(
      ["Company Admin", "Sales Master Manager", "Purchase Master Manager"].sort()
    );
    expect(diff.next).toEqual(expect.arrayContaining(desired));
  });

  test("manager -> member strips all manager roles and keeps external roles", () => {
    const current = [
      ...mapFlowRoleToErpnextRoles("manager").map((r) => r.role),
      "System Manager",
      "External Approver",
    ];
    const desired = mapFlowRoleToErpnextRoles("member").map((r) => r.role);
    const diff = computeManagedRoleDiff(current, desired);

    expect(diff.next).not.toContain("Sales Manager");
    expect(diff.next).not.toContain("Purchase Manager");
    expect(diff.next).not.toContain("Stock Manager");
    expect(diff.next).not.toContain("Accounts Manager");
    expect(diff.next).toContain("System Manager");
    expect(diff.next).toContain("External Approver");
    expect(diff.next).toEqual(expect.arrayContaining(desired));
  });
});

test.describe("platform admin publish isolation", () => {
  const originalEmails = process.env.PLATFORM_ADMIN_EMAILS;
  const originalIds = process.env.PLATFORM_ADMIN_USER_IDS;

  test.afterEach(() => {
    if (originalEmails === undefined) delete process.env.PLATFORM_ADMIN_EMAILS;
    else process.env.PLATFORM_ADMIN_EMAILS = originalEmails;

    if (originalIds === undefined) delete process.env.PLATFORM_ADMIN_USER_IDS;
    else process.env.PLATFORM_ADMIN_USER_IDS = originalIds;
  });

  test("allowlisted email is platform admin, a tenant admin is not", () => {
    process.env.PLATFORM_ADMIN_EMAILS = "ops@flowos.example, second@flowos.example";
    delete process.env.PLATFORM_ADMIN_USER_IDS;

    expect(
      isPlatformAdminIdentity({ email: "OPS@FlowOS.example", userId: "usr_tenant" })
    ).toBe(true);
    expect(
      isPlatformAdminIdentity({ email: "owner@tenant.example", userId: "usr_tenant" })
    ).toBe(false);
  });

  test("allowlisted user id is platform admin even without an email match", () => {
    delete process.env.PLATFORM_ADMIN_EMAILS;
    process.env.PLATFORM_ADMIN_USER_IDS = "usr_ops_1,usr_ops_2";

    expect(isPlatformAdminIdentity({ email: "someone@example.com", userId: "usr_ops_2" })).toBe(
      true
    );
    expect(isPlatformAdminIdentity({ email: "owner@tenant.example", userId: "usr_tenant" })).toBe(
      false
    );
  });

  test("an empty allowlist grants nobody platform admin", () => {
    delete process.env.PLATFORM_ADMIN_EMAILS;
    delete process.env.PLATFORM_ADMIN_USER_IDS;

    expect(
      isPlatformAdminIdentity({ email: "owner@tenant.example", userId: "usr_tenant" })
    ).toBe(false);
  });
});

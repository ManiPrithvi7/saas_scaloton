import { test, expect } from "@playwright/test";
import {
  activationProblem,
  entitlementChangeProblem,
  validateEntitlementsBody,
  type ReserveMembershipView,
} from "../src/lib/reserves/contract";
import { fetchSettings } from "../src/lib/reserves/client";

function flags(over: Record<string, boolean> = {}) {
  return {
    is_hod: false,
    is_operator: false,
    is_receiver: false,
    is_reserve_admin: false,
    active: true,
    ...over,
  };
}

function baseBody(over: Record<string, unknown> = {}) {
  return {
    erp_user: "ops@acme.example",
    flags: flags({ is_hod: true }),
    expected_revision: 7,
    operation_key: "FO-ENT-ACME-0001",
    ...over,
  };
}

function membership(over: Partial<ReserveMembershipView> = {}): ReserveMembershipView {
  return {
    erpUser: "ops@acme.example",
    fullName: "Ops Lead",
    isHod: false,
    isOperator: false,
    isReceiver: false,
    isReserveAdmin: false,
    active: true,
    ...over,
  };
}

test.describe("set_user_entitlements validation", () => {
  test("accepts a complete four-flag request", () => {
    const body = validateEntitlementsBody(baseBody());
    expect(body.ok).toBe(true);
    if (body.ok) {
      expect(body.value.erp_user).toBe("ops@acme.example");
      expect(body.value.flags.is_hod).toBe(true);
      expect(body.value.expected_revision).toBe(7);
    }
  });

  test("rejects a v1 source_member_id body", () => {
    const body = validateEntitlementsBody({
      source_member_id: "tm_1",
      entitlement: "hod",
    });
    expect(body.ok).toBe(false);
  });

  test("rejects unknown fields, unknown flag names and non-boolean flags", () => {
    expect(validateEntitlementsBody(baseBody({ is_hod: true })).ok).toBe(false);
    expect(validateEntitlementsBody(baseBody({ flags: { ...flags(), is_admin: true } })).ok).toBe(false);
    expect(validateEntitlementsBody(baseBody({ flags: { ...flags(), is_hod: "yes" } })).ok).toBe(false);
  });

  test("rejects a blank target and a fractional or negative revision", () => {
    expect(validateEntitlementsBody(baseBody({ erp_user: "  " })).ok).toBe(false);
    expect(validateEntitlementsBody(baseBody({ expected_revision: 2.5 })).ok).toBe(false);
    expect(validateEntitlementsBody(baseBody({ expected_revision: -1 })).ok).toBe(false);
    expect(validateEntitlementsBody(baseBody({ expected_revision: null })).ok).toBe(true);
  });

  test("rejects an operation key that cannot be retried safely", () => {
    expect(validateEntitlementsBody(baseBody({ operation_key: "short" })).ok).toBe(false);
    expect(validateEntitlementsBody(baseBody({ operation_key: "FO ENT / 1" })).ok).toBe(false);
  });
});

test.describe("activation invariants", () => {
  test("an enabled company needs at least one active HOD", () => {
    expect(activationProblem([])).toMatch(/HOD/i);
    expect(activationProblem([membership({ isOperator: true })])).toMatch(/HOD/i);
    expect(activationProblem([membership({ isHod: true })])).toMatch(/operator or receiver/i);
  });

  test("one active HOD and one active operator or receiver satisfies activation", () => {
    expect(activationProblem([membership({ isHod: true, isOperator: true })])).toBeNull();
    expect(
      activationProblem([
        membership({ erpUser: "hod@acme.example", isHod: true }),
        membership({ erpUser: "recv@acme.example", isReceiver: true }),
      ])
    ).toBeNull();
  });

  test("inactive memberships do not count", () => {
    expect(activationProblem([membership({ isHod: true, isOperator: true, active: false })])).toMatch(
      /HOD/i
    );
  });

  test("removing the last active HOD is rejected only while routing is on", () => {
    const memberships = [
      membership({ erpUser: "hod@acme.example", isHod: true }),
      membership({ erpUser: "ops@acme.example", isOperator: true }),
    ];
    const nextFlags = flags({ active: true });

    expect(
      entitlementChangeProblem({
        memberships,
        erpUser: "hod@acme.example",
        nextFlags,
        enabled: true,
      })
    ).toMatch(/no active HOD/i);

    expect(
      entitlementChangeProblem({
        memberships,
        erpUser: "hod@acme.example",
        nextFlags,
        enabled: false,
      })
    ).toBeNull();
  });

  test("removing the last active operator or receiver is rejected while routing is on", () => {
    const memberships = [
      membership({ erpUser: "hod@acme.example", isHod: true }),
      membership({ erpUser: "ops@acme.example", isOperator: true }),
    ];

    expect(
      entitlementChangeProblem({
        memberships,
        erpUser: "ops@acme.example",
        nextFlags: flags({ active: true }),
        enabled: true,
      })
    ).toMatch(/no active operator or receiver/i);
  });
});

test.describe("get_settings v2 parsing", () => {
  test("reads settings and membership rows from the v2 envelope", async () => {
    const payload = {
      message: {
        status: "ok",
        revision: 7,
        data: {
          settings: {
            company: "ACME",
            enabled: 0,
            expiry_hours: 4,
            recipients: [],
            pools: [],
          },
          memberships: [
            {
              erp_user: "ops@acme.example",
              full_name: "Ops Lead",
              is_hod: 1,
              is_operator: 0,
              is_receiver: 0,
              is_reserve_admin: 0,
              active: 1,
            },
          ],
        },
      },
    };
    const client = { getMethodPath: async () => payload.message } as unknown as Parameters<
      typeof fetchSettings
    >[0];

    const result = await fetchSettings(client, "ACME");
    expect(result.revision).toBe(7);
    expect(result.data.company).toBe("ACME");
    expect(result.data.memberships).toEqual([
      {
        erpUser: "ops@acme.example",
        fullName: "Ops Lead",
        isHod: true,
        isOperator: false,
        isReceiver: false,
        isReserveAdmin: false,
        active: true,
      },
    ]);
  });

  test("a v1 payload still parses and simply has no memberships", async () => {
    const payload = {
      message: {
        status: "ok",
        revision: 3,
        data: { company: "ACME", enabled: 1, expiry_hours: 2, recipients: [], pools: [] },
      },
    };
    const client = { getMethodPath: async () => payload.message } as unknown as Parameters<
      typeof fetchSettings
    >[0];

    const result = await fetchSettings(client, "ACME");
    expect(result.revision).toBe(3);
    expect(result.data.enabled).toBe(true);
    expect(result.data.memberships).toEqual([]);
  });
});

import { test, expect } from "@playwright/test";
import type { Session } from "next-auth";
import {
  ERPNEXT_AUTHZ_FRESH_MS,
  cachedVerbMask,
  hasSnapshotVerb,
  invalidateSnapshotForUser,
  maskAllows,
  memoizeVerbs,
  snapshotKey,
  type AuthSnapshot,
} from "../src/lib/auth/session-snapshot";
import type { ERPNextClientInstance } from "../src/lib/erpnext/client";
import { docCacheKey, getCached, keysWithPrefix, setCached } from "../src/lib/erpnext/cache";

function snapshot(overrides: Partial<AuthSnapshot> = {}): AuthSnapshot {
  const now = Date.now();
  return {
    v: 1,
    sid: "sid-1",
    orgId: "org-1",
    userId: "user-1",
    orgRole: "member",
    erpUser: "member@example.com",
    company: "Acme Pvt Ltd",
    moduleAccess: ["sales"],
    verbs: {},
    generatedAt: now,
    expiresAt: now + 60 * 60 * 1000,
    ...overrides,
  };
}

/** Counts the `frappe.client.has_permission` POSTs a probe path costs. */
function countingClient(hasPermission: boolean) {
  let calls = 0;
  const client = {
    postMethodPath: async () => {
      calls++;
      return { has_permission: hasPermission };
    },
  } as unknown as ERPNextClientInstance;
  return { client, probeCount: () => calls };
}

/**
 * Seed the entry instead of building it: `getAuthzSnapshot` reaches
 * `orgCompanyForSession`, whose dynamic `@/lib/...` import the Playwright
 * transform cannot resolve. A cached hit skips that path entirely, which is the
 * state every request after the first is in anyway.
 */
function seedSnapshot(orgId: string, userId: string): void {
  setCached(snapshotKey(orgId, userId), snapshot({ orgId, userId }), 60 * 60 * 1000);
}

test.describe("authorization snapshot", () => {
  test("keys are per user inside one organization", () => {
    expect(snapshotKey("org-1", "user-1")).toBe("authz:v1:org-1:user-1");
    expect(snapshotKey("org-1", "user-2")).not.toBe(snapshotKey("org-1", "user-1"));
    expect(snapshotKey("org-2", "user-1")).not.toBe(snapshotKey("org-1", "user-1"));
  });

  test("the mask grants exactly the bits it carries", () => {
    expect(maskAllows(1, "read")).toBe(true);
    expect(maskAllows(1, "write")).toBe(false);
    expect(maskAllows(3, "write")).toBe(true);
    expect(maskAllows(0, "read")).toBe(false);
    // Unknown is not the same as denied: the caller must go probe.
    expect(maskAllows(undefined, "read")).toBe(false);
  });

  test("a denial ages out on freshMs while a grant survives the session", () => {
    const stale = Date.now() - ERPNEXT_AUTHZ_FRESH_MS - 1000;
    const s = snapshot({
      verbs: {
        "Sales Invoice": { mask: 0, at: stale },
        Item: { mask: 1, at: stale },
        "Sales Order": { mask: 0, at: Date.now() },
      },
    });
    expect(cachedVerbMask(s, "Sales Invoice")).toBeUndefined();
    expect(cachedVerbMask(s, "Item")).toBe(1);
    expect(cachedVerbMask(s, "Sales Order")).toBe(0);
    expect(cachedVerbMask(s, "Warehouse")).toBeUndefined();
  });

  test("memoizing writes through without sliding the session-bound expiry", () => {
    const expiresAt = Date.now() + 5 * 60 * 1000;
    memoizeVerbs(snapshot({ orgId: "org-memo", userId: "memo-user", expiresAt }), { Item: 3 });

    const stored = getCached<AuthSnapshot>(snapshotKey("org-memo", "memo-user"));
    expect(stored?.verbs.Item?.mask).toBe(3);
    expect(stored?.expiresAt).toBe(expiresAt);
  });

  test("an entry that already outlived its session is not revived", () => {
    memoizeVerbs(
      snapshot({ orgId: "org-memo", userId: "expired-user", expiresAt: Date.now() - 1 }),
      { Item: 31 }
    );
    expect(getCached(snapshotKey("org-memo", "expired-user"))).toBeNull();
  });

  test("twelve reads cost one permission probe", async () => {
    const session = {
      user: { id: "probe-user", orgId: "org-probe" },
      expires: "2099-01-01",
    } as Session;
    seedSnapshot("org-probe", "probe-user");
    const { client, probeCount } = countingClient(true);

    for (let i = 0; i < 12; i++) {
      expect(await hasSnapshotVerb(session, "Item", "read", client)).toBe(true);
    }
    // Five because the matrix asks all five verbs at once; the point is that it is
    // five once, not sixty.
    expect(probeCount()).toBe(5);
  });

  test("one member's cached verbs never answer for another in the same org", async () => {
    const owner = { user: { id: "grant-owner", orgId: "org-shared" }, expires: "2099-01-01" } as Session;
    const member = { user: { id: "grant-member", orgId: "org-shared" }, expires: "2099-01-01" } as Session;
    seedSnapshot("org-shared", "grant-owner");
    seedSnapshot("org-shared", "grant-member");
    const allowed = countingClient(true);
    const denied = countingClient(false);

    expect(await hasSnapshotVerb(owner, "Payment Entry", "read", allowed.client)).toBe(true);
    expect(await hasSnapshotVerb(member, "Payment Entry", "read", denied.client)).toBe(false);
    expect(allowed.probeCount()).toBe(5);
    expect(denied.probeCount()).toBe(5);
  });

  test("revoking one member spares the neighbour whose id extends theirs", () => {
    const short = snapshotKey("org-prefix", "user-1");
    const long = snapshotKey("org-prefix", "user-12");
    setCached(short, snapshot({ orgId: "org-prefix", userId: "user-1" }), 60_000);
    setCached(long, snapshot({ orgId: "org-prefix", userId: "user-12" }), 60_000);
    setCached(
      docCacheKey({ site: "s", orgId: "org-prefix", userId: "user-1", doctype: "Sales Order", name: "SO-1" }),
      { name: "SO-1" },
      60_000
    );
    setCached(
      docCacheKey({ site: "s", orgId: "org-prefix", userId: "user-12", doctype: "Sales Order", name: "SO-2" }),
      { name: "SO-2" },
      60_000
    );

    invalidateSnapshotForUser("org-prefix", "user-1");

    expect(getCached(short)).toBeNull();
    expect(getCached(long)).not.toBeNull();
    expect(
      getCached(docCacheKey({ site: "s", orgId: "org-prefix", userId: "user-1", doctype: "Sales Order", name: "SO-1" }))
    ).toBeNull();
    expect(
      getCached(docCacheKey({ site: "s", orgId: "org-prefix", userId: "user-12", doctype: "Sales Order", name: "SO-2" }))
    ).not.toBeNull();
  });

  test("an org-wide flush reaches that org only", () => {
    const inOrg = [snapshotKey("org-flush", "a"), snapshotKey("org-flush", "b")];
    const lookalike = snapshotKey("org-flush-2", "a");
    for (const key of [...inOrg, lookalike]) {
      const [orgId, userId] = key.slice("authz:v1:".length).split(":");
      setCached(key, snapshot({ orgId, userId }), 60_000);
    }

    const found = keysWithPrefix("authz:v1:org-flush:").sort();
    expect(found).toEqual([...inOrg].sort());
    expect(found).not.toContain(lookalike);
  });
});

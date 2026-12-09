import { createServer, type Server } from "node:http";
import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";
import type { Session } from "next-auth";
import { test, expect } from "@playwright/test";
import {
  getCached,
  invalidateCache,
  readWithStale,
  refreshInFlight,
  setCached,
  withInFlight,
} from "../src/lib/erpnext/cache";

/* eslint-disable @typescript-eslint/no-require-imports */
// The requires below are deliberate: see the beforeAll comment.

let seq = 0;
const nextKey = () => `dedup:${++seq}:`;
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/**
 * The cache decides freshness from Date.now alone, so ageing an entry is a clock
 * problem rather than a waiting one. Nothing else in these tests reads the wall
 * clock while this is patched.
 */
async function withAge<T>(aheadMs: number, fn: () => Promise<T>): Promise<T> {
  const realNow = Date.now;
  Date.now = () => realNow() + aheadMs;
  try {
    return await fn();
  } finally {
    Date.now = realNow;
  }
}

test.describe("withInFlight", () => {
  test("collapses concurrent misses into one build", async () => {
    const key = nextKey();
    let calls = 0;
    const results = await Promise.all(
      Array.from({ length: 8 }, () =>
        withInFlight(key, 60_000, async () => {
          calls += 1;
          await sleep(20);
          return { built: calls };
        })
      )
    );
    expect(calls).toBe(1);
    expect(results).toEqual(Array.from({ length: 8 }, () => ({ built: 1 })));
  });

  test("serves the completed build from the cache", async () => {
    const key = nextKey();
    let calls = 0;
    const fetcher = async () => ({ built: ++calls });
    await withInFlight(key, 60_000, fetcher);
    const second = await withInFlight(key, 60_000, fetcher);
    expect(calls).toBe(1);
    expect(second).toEqual({ built: 1 });
  });

  test("a build that was invalidated mid-flight neither caches nor blocks a rebuild", async () => {
    const key = nextKey();
    let calls = 0;
    const fetcher = async () => {
      const mine = ++calls;
      await sleep(30);
      return { built: mine };
    };

    const inFlight = withInFlight(key, 60_000, fetcher);
    await sleep(5);
    invalidateCache("dedup:");
    const stale = await inFlight;

    // Without the identity check this is where a superseded build silently
    // re-populates the key the caller just invalidated.
    expect(getCached(key)).toBeNull();

    const fresh = await withInFlight(key, 60_000, fetcher);
    expect(calls).toBe(2);
    expect(stale).toEqual({ built: 1 });
    expect(fresh).toEqual({ built: 2 });
  });

  test("a failed build does not poison the guard", async () => {
    const key = nextKey();
    await expect(
      withInFlight(key, 60_000, async () => {
        await sleep(10);
        throw new Error("upstream down");
      })
    ).rejects.toThrow("upstream down");

    expect(getCached(key)).toBeNull();
    await expect(withInFlight(key, 60_000, async () => "retried")).resolves.toBe("retried");
  });
});

test.describe("stale reads", () => {
  test("the fresh window and the hard expiry are different things", async () => {
    const key = nextKey();
    expect((await withAge(0, async () => readWithStale(key, 1_000))).state).toBe("miss");

    setCached(key, { v: 1 }, 60_000);
    expect((await withAge(0, async () => readWithStale<{ v: number }>(key, 60_000))).value?.v).toBe(1);
    expect((await withAge(0, async () => readWithStale(key, 60_000))).state).toBe("fresh");

    // Inside the hard expiry but past the fresh window: usable, and due a rebuild.
    expect((await withAge(5_000, async () => readWithStale(key, 1_000))).state).toBe("stale");

    // Past the hard expiry it is gone rather than stale, so a caller blocks.
    expect((await withAge(61_000, async () => readWithStale(key, 1_000))).state).toBe("miss");
    expect(getCached(key)).toBeNull();
  });

  test("refreshInFlight rebuilds what withInFlight would serve from cache", async () => {
    const key = nextKey();
    let calls = 0;
    const fetcher = async () => ({ built: ++calls });

    await withInFlight(key, 60_000, fetcher);
    expect(calls).toBe(1);

    // The point of the second primitive: a caller already holding a stale value
    // must not have the cache hit handed straight back to it.
    const refreshed = await refreshInFlight(key, 60_000, fetcher);
    expect(calls).toBe(2);
    expect(refreshed).toEqual({ built: 2 });
  });

  test("a refresh that is invalidated mid-flight does not resurrect the old value", async () => {
    const key = nextKey();
    setCached(key, { built: 0 }, 60_000);
    const work = refreshInFlight(key, 60_000, async () => {
      await sleep(10);
      return { built: 1 };
    });
    invalidateCache(key);
    await work;
    expect(getCached(key)).toBeNull();
  });
});

// The first three are real ERP names on purpose; the last one cannot appear in
// the seed list, which is what separates a real registry from a degraded one.
const DOC_TYPE_ROWS = [
  { name: "Customer", module: "Selling" },
  { name: "Item", module: "Stock" },
  { name: "Sales Invoice", module: "Accounts" },
  { name: "Widget Factory Settings", module: "Manufacturing" },
];

const PROVISIONED_USER = "stub-provisioned-user";
const BARE_USER = "stub-bare-user";
// Separate SaaS identities holding one ERP credential - what every tenant looks
// like while the service account answers for all of them.
const SHARED_CRED_USERS = ["stub-shared-1", "stub-shared-2", "stub-shared-3"];

type StubState = {
  listStatus: number;
  permStatus: number;
  hasPermission: boolean;
  listCalls: number;
  permCalls: number;
};

const state: StubState = { listStatus: 200, permStatus: 200, hasPermission: true, listCalls: 0, permCalls: 0 };

let server: Server;
let storePath: string;

type Permissions = typeof import("../src/lib/auth/permissions");
type Registry = typeof import("../src/lib/erpnext/module-registry");
type ClientFactory = typeof import("../src/lib/erpnext/client-factory");
type Guard = typeof import("../src/lib/erpnext/permitted-doctypes");

let perms: Permissions;
let registry: Registry;
let factory: ClientFactory;
let guard: Guard;

/**
 * These modules read ERNEXT_URL, the fallback flag and the store path at module
 * load, so the env has to be in place before they are required. require rather
 * than import: Playwright transpiles this file to CJS, where a dynamic import of
 * TS source throws, and a static import would run before this setup.
 */
test.beforeAll(async () => {
  const { encryptSecret } = require("../src/lib/users/crypto") as typeof import("../src/lib/users/crypto");
  storePath = path.join(os.tmpdir(), `saas-permission-errors-users-${process.pid}.json`);
  const users = [
    {
      id: PROVISIONED_USER,
      email: "provisioned@example.test",
      name: "Provisioned",
      erpnextUserId: "provisioned@example.test",
      erpnextApiKey: "stub-user-key",
      erpnextApiSecret: encryptSecret("stub-user-secret"),
      erpnextRoles: ["Sales User"],
    },
    {
      id: BARE_USER,
      email: "bare@example.test",
      name: "Bare",
      erpnextUserId: null,
      erpnextApiKey: null,
      erpnextApiSecret: null,
      erpnextRoles: [],
    },
    ...SHARED_CRED_USERS.map((id) => ({
      id,
      email: `${id}@example.test`,
      name: id,
      erpnextUserId: `shared@example.test`,
      erpnextApiKey: "stub-shared-key",
      erpnextApiSecret: encryptSecret("stub-shared-secret"),
      erpnextRoles: ["Stock User"],
    })),
  ];
  await fs.writeFile(storePath, JSON.stringify({ users }));

  server = createServer((req, res) => {
    let body = "";
    req.on("data", (chunk) => (body += chunk));
    req.on("end", () => {
      const url = req.url ?? "";
      if (url.endsWith("/api/method/frappe.client.has_permission")) {
        state.permCalls += 1;
        if (state.permStatus !== 200) {
          res.writeHead(state.permStatus, { "Content-Type": "application/json" });
          return res.end(JSON.stringify({ message: "boom", exc_type: "InternalServerError" }));
        }
        res.writeHead(200, { "Content-Type": "application/json" });
        return res.end(JSON.stringify({ message: { has_permission: state.hasPermission } }));
      }
      if (url.startsWith("/api/v2/document/DocType")) {
        state.listCalls += 1;
        if (state.listStatus !== 200) {
          res.writeHead(state.listStatus, { "Content-Type": "application/json" });
          return res.end(JSON.stringify({ message: "boom" }));
        }
        res.writeHead(200, { "Content-Type": "application/json" });
        return res.end(JSON.stringify({ data: DOC_TYPE_ROWS }));
      }
      res.writeHead(404, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ message: `unexpected ${url}` }));
    });
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const address = server.address();
  if (!address || typeof address === "string") throw new Error("stub server failed to bind");

  process.env.ERNEXT_URL = `http://127.0.0.1:${address.port}`;
  // No service account: every request below has to be answered as the provisioned
  // user, so a silent escalation would surface as a missing credential error.
  process.env.ERNEXT_API_KEY = "";
  process.env.ERNEXT_API_SECRET = "";
  process.env.ALLOW_SERVICE_ACCOUNT_FALLBACK = "false";
  // Empty, not deleted: prisma's client loads .env on require and dotenv only
  // fills unset keys, so "" survives and forces the JSON store.
  process.env.DATABASE_URL = "";
  process.env.USER_STORE_PATH = storePath;

  perms = require("../src/lib/auth/permissions");
  registry = require("../src/lib/erpnext/module-registry");
  factory = require("../src/lib/erpnext/client-factory");
  guard = require("../src/lib/erpnext/permitted-doctypes");
});

test.afterAll(async () => {
  server?.close();
  await fs.rm(storePath, { force: true });
});

const sessionFor = (userId: string) => ({ user: { id: userId, email: `${userId}@test` } }) as Session;

test.beforeEach(() => {
  state.listStatus = 200;
  state.permStatus = 200;
  state.hasPermission = true;
  invalidateCache("modules:");
  invalidateCache("dedup:");
});

test.describe("client.hasPermission", () => {
  test("a 500 throws instead of being answered as a denial", async () => {
    state.permStatus = 500;
    const client = await factory.getERPNextClientForSession(sessionFor(PROVISIONED_USER));
    await expect(client.hasPermission("Item", "", "read")).rejects.toBeInstanceOf(factory.ErpTransientError);
  });

  test("a 403 is a real answer and still reads as a denial", async () => {
    state.permStatus = 403;
    const client = await factory.getERPNextClientForSession(sessionFor(PROVISIONED_USER));
    await expect(client.hasPermission("Item", "", "read")).resolves.toBe(false);
  });
});

test.describe("getPermissions", () => {
  test("one unanswered verb probe rejects the whole read", async () => {
    const before = state.permCalls;
    state.permStatus = 500;
    await expect(perms.getPermissions(PROVISIONED_USER, "Leaky Doctype")).rejects.toBeInstanceOf(
      factory.ErpTransientError
    );
    expect(state.permCalls - before).toBeGreaterThan(0);

    // Nothing partial may survive the failure.
    state.permStatus = 200;
    await expect(perms.getPermissions(PROVISIONED_USER, "Leaky Doctype")).resolves.toMatchObject({
      read: true,
    });
  });

  test("a user without credentials is denied, not thrown", async () => {
    const before = state.permCalls;
    await expect(perms.getPermissions(BARE_USER, "Item")).resolves.toEqual({
      read: false,
      write: false,
      create: false,
      delete: false,
      submit: false,
    });
    expect(state.permCalls - before).toBe(0);
  });

  test("concurrent callers share one five-verb probe", async () => {
    const before = state.permCalls;
    const results = await Promise.all(
      Array.from({ length: 12 }, () => perms.getPermissions(PROVISIONED_USER, "Shared Doctype"))
    );
    expect(state.permCalls - before).toBe(5);
    expect(results[0].read).toBe(true);
  });

  test("invalidating while a probe runs forces a second probe", async () => {
    const before = state.permCalls;
    const first = perms.getPermissions(PROVISIONED_USER, "Raced Doctype");
    await sleep(5);
    perms.invalidatePermissionsForDoctypes(["Raced Doctype"]);
    await first;
    await perms.getPermissions(PROVISIONED_USER, "Raced Doctype");
    expect(state.permCalls - before).toBe(10);
  });
});

test.describe("degraded registry", () => {
  test("an unreachable ERP returns the seed uncached and says so", async () => {
    state.listStatus = 500;
    const warnings: unknown[][] = [];
    const originalWarn = console.warn;
    console.warn = (...args: unknown[]) => warnings.push(args);
    let degraded;
    try {
      degraded = await registry.getModuleRegistryForSession(sessionFor(PROVISIONED_USER));
    } finally {
      console.warn = originalWarn;
    }
    expect(degraded.degraded).toBe(true);
    expect(degraded.allDoctypeNames).not.toContain("Widget Factory Settings");
    expect(warnings.filter((w) => String(w[0]).includes("seed module list")).length).toBe(1);

    // Uncached: the next caller retries instead of inheriting the degraded list.
    const listBefore = state.listCalls;
    state.listStatus = 200;
    const recovered = await registry.getModuleRegistryForSession(sessionFor(PROVISIONED_USER));
    expect(state.listCalls).toBeGreaterThan(listBefore);
    expect(recovered.degraded).toBeUndefined();
    expect(recovered.allDoctypeNames).toContain("Widget Factory Settings");
  });

  test("distinct users on one credential build the registry once", async () => {
    const before = { list: state.listCalls, perm: state.permCalls };
    const sessions = [0, 1, 2, 0, 1, 2].map((i) => sessionFor(SHARED_CRED_USERS[i]));
    const built = await Promise.all(sessions.map((s) => registry.getModuleRegistryForSession(s)));
    expect(state.listCalls - before.list).toBe(1);
    expect(state.permCalls - before.perm).toBe(DOC_TYPE_ROWS.length);
    expect(built.every((r) => r.allDoctypeNames.includes("Widget Factory Settings"))).toBe(true);

    const warm = await registry.getModuleRegistryForSession(sessionFor(SHARED_CRED_USERS[0]));
    expect(state.listCalls - before.list).toBe(1);
    expect(warm.modules.length).toBeGreaterThan(0);
  });

  test("the same credential in another org builds its own registry", async () => {
    const before = state.listCalls;
    await registry.getModuleRegistryForSession(sessionFor(SHARED_CRED_USERS[0]));
    const otherOrg = { user: { id: SHARED_CRED_USERS[1], orgId: "org-other" } } as Session;
    await registry.getModuleRegistryForSession(otherOrg);
    // Custom modules merge per org, so sharing one build across orgs would leak
    // one tenant's published modules into another sidebar.
    expect(state.listCalls - before).toBe(2);
  });
});

test.describe("stale-while-revalidate registry", () => {
  test("an aged entry answers at once and the rebuild runs behind it", async () => {
    invalidateCache("modules:");
    const built = await registry.getModuleRegistryForSession(sessionFor(SHARED_CRED_USERS[0]));
    expect(built.degraded).toBeUndefined();

    const before = state.listCalls;
    const served = await withAge(16 * 60 * 1000, () =>
      registry.getModuleRegistryForSession(sessionFor(SHARED_CRED_USERS[0]))
    );
    expect(served.allDoctypeNames).toEqual(built.allDoctypeNames);

    // The caller got the aged answer; the rebuild is what the ERP sees next.
    await expect.poll(() => state.listCalls, { timeout: 5_000 }).toBe(before + 1);

    // And it replaced the entry, so the window closes instead of rebuilding per hit.
    const quiet = state.listCalls;
    await registry.getModuleRegistryForSession(sessionFor(SHARED_CRED_USERS[0]));
    expect(state.listCalls).toBe(quiet);
  });

  test("an outage leaves an aged registry standing instead of the seed", async () => {
    const built = await registry.getModuleRegistryForSession(sessionFor(SHARED_CRED_USERS[0]));
    expect(built.degraded).toBeUndefined();

    state.listStatus = 500;
    const warnings: unknown[][] = [];
    const originalWarn = console.warn;
    console.warn = (...args: unknown[]) => warnings.push(args);
    let served;
    try {
      served = await withAge(16 * 60 * 1000, () =>
        registry.getModuleRegistryForSession(sessionFor(SHARED_CRED_USERS[0]))
      );
      // The refresh runs behind the answer, so it is still in flight here.
      await sleep(150);
    } finally {
      console.warn = originalWarn;
      state.listStatus = 200;
    }

    // A build on the request path would have thrown here and answered with the
    // 24-doctype seed; the aged entry is both faster and more truthful.
    expect(served.degraded).toBeUndefined();
    expect(served.generatedAt).toBe(built.generatedAt);
    expect(served.allDoctypeNames).toContain("Widget Factory Settings");
    expect(warnings.filter((w) => String(w[0]).includes("rebuild failed")).length).toBe(1);
  });

  test("concurrent aged callers share one rebuild", async () => {
    await registry.getModuleRegistryForSession(sessionFor(SHARED_CRED_USERS[0]));
    const before = state.listCalls;

    const served = await withAge(16 * 60 * 1000, () =>
      Promise.all(
        [0, 1, 2].map((i) =>
          registry.getModuleRegistryForSession(sessionFor(SHARED_CRED_USERS[i]))
        )
      )
    );
    expect(served.every((r) => r.allDoctypeNames.includes("Widget Factory Settings"))).toBe(true);
    await expect.poll(() => state.listCalls, { timeout: 5_000 }).toBe(before + 1);
  });
});

test.describe("doctype guard", () => {
  test("a degraded registry cannot deny a doctype outside the seed", async () => {
    state.listStatus = 500;
    const originalWarn = console.warn;
    console.warn = () => {};
    try {
      const seedHit = await guard.assertPermittedDoctypeForSession(sessionFor(PROVISIONED_USER), "Customer");
      expect(seedHit.ok).toBe(true);

      const unknown = await guard.assertPermittedDoctypeForSession(sessionFor(PROVISIONED_USER), "BOM");
      expect(unknown).toMatchObject({ ok: false, status: 503 });
    } finally {
      console.warn = originalWarn;
    }
  });

  test("a real denial still answers 403", async () => {
    state.hasPermission = false;
    const originalWarn = console.warn;
    console.warn = () => {};
    let result;
    try {
      result = await guard.assertPermittedDoctypeForSession(sessionFor(PROVISIONED_USER), "Item");
    } finally {
      console.warn = originalWarn;
    }
    expect(result).toMatchObject({ ok: false, status: 403 });
  });
});

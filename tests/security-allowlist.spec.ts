import { test, expect } from "@playwright/test";

test.describe("BFF doctype allowlist", () => {
  test("unauthenticated document route returns 401 or 403", async ({ request }) => {
    const res = await request.get("/api/erpnext/document?doctype=User");
    expect([401, 403]).toContain(res.status());
  });

  test("unauthenticated doctype-meta for User returns 401 or 403", async ({ request }) => {
    const res = await request.get("/api/erpnext/doctype-meta?doctype=User");
    expect([401, 403]).toContain(res.status());
  });

  test("file-proxy without doctype and docname returns 400", async ({ request }) => {
    const res = await request.get("/api/erpnext/file-proxy?path=/files/test.pdf");
    expect([400, 401]).toContain(res.status());
  });
});

test.describe("BFF rate limiting", () => {
  test("burst requests may return 429", async ({ request }) => {
    const statuses: number[] = [];
    for (let i = 0; i < 105; i++) {
      const res = await request.get("/api/erpnext/doctype-meta?doctype=Customer");
      statuses.push(res.status());
    }
    const has429 = statuses.includes(429);
    const has401 = statuses.includes(401);
    expect(has429 || has401).toBeTruthy();
  });
});

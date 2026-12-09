import { test, expect } from "@playwright/test";

/**
 * Permission E2E — requires staging env vars:
 * PLAYWRIGHT_SALES_EMAIL, PLAYWRIGHT_SALES_PASSWORD
 * PLAYWRIGHT_READONLY_EMAIL, PLAYWRIGHT_READONLY_PASSWORD
 * PLAYWRIGHT_STOCKLESS_EMAIL, PLAYWRIGHT_STOCKLESS_PASSWORD (member with
 * moduleAccess that excludes "stock")
 * PLAYWRIGHT_BROKEN_SECRET_EMAIL, PLAYWRIGHT_BROKEN_SECRET_PASSWORD (member whose
 * erpnextApiSecretEnc was deliberately corrupted; re-sync them afterwards)
 */
const salesEmail = process.env.PLAYWRIGHT_SALES_EMAIL;
const salesPassword = process.env.PLAYWRIGHT_SALES_PASSWORD;
const readonlyEmail = process.env.PLAYWRIGHT_READONLY_EMAIL;
const readonlyPassword = process.env.PLAYWRIGHT_READONLY_PASSWORD;
const stocklessEmail = process.env.PLAYWRIGHT_STOCKLESS_EMAIL;
const stocklessPassword = process.env.PLAYWRIGHT_STOCKLESS_PASSWORD;
const brokenSecretEmail = process.env.PLAYWRIGHT_BROKEN_SECRET_EMAIL;
const brokenSecretPassword = process.env.PLAYWRIGHT_BROKEN_SECRET_PASSWORD;

async function signIn(page: import("@playwright/test").Page, email: string, password: string) {
  await page.goto("/");
  await page.fill('input[name="email"], input[type="email"]', email);
  await page.fill('input[name="password"], input[type="password"]', password);
  await page.click('button[type="submit"]');
  await page.waitForURL("**/dashboard**", { timeout: 30_000 });
}

test.describe("Permission-aware UI", () => {
  test.skip(!readonlyEmail || !readonlyPassword, "Set PLAYWRIGHT_READONLY_* env vars");

  test("read-only user: New button hidden on customer list", async ({ page }) => {
    await signIn(page, readonlyEmail!, readonlyPassword!);
    await page.goto("/dashboard/sales/customer");
    await expect(page.getByRole("link", { name: /^New/i })).toHaveCount(0);
  });
});

test.describe("Sales user permissions", () => {
  test.skip(!salesEmail || !salesPassword, "Set PLAYWRIGHT_SALES_* env vars");

  test("sales user: customer list loads", async ({ page }) => {
    await signIn(page, salesEmail!, salesPassword!);
    await page.goto("/dashboard/sales/customer");
    await expect(page.locator("h1, h2").first()).toBeVisible();
  });
});

test.describe("guards deny instead of escalating", () => {
  test.skip(
    !stocklessEmail || !stocklessPassword,
    "Set PLAYWRIGHT_STOCKLESS_* env vars for a member without the stock module"
  );

  test("member without the stock module gets 403, not Administrator data", async ({ page }) => {
    await signIn(page, stocklessEmail!, stocklessPassword!);
    const res = await page.request.get("/api/erpnext/document?doctype=Item");
    expect(res.status()).toBe(403);
  });
});

test.describe("undecryptable credentials fail loudly", () => {
  test.skip(
    !brokenSecretEmail || !brokenSecretPassword,
    "Set PLAYWRIGHT_BROKEN_SECRET_* env vars for a member with a corrupted erpnextApiSecretEnc"
  );

  test("a rotated secret does not fall back to the service account", async ({ page }) => {
    await signIn(page, brokenSecretEmail!, brokenSecretPassword!);
    const res = await page.request.get("/api/erpnext/document?doctype=Customer");
    // SecretDecryptError propagates out of getCredentialsOrThrow, so the route
    // answers 5xx. The assertion that matters is the absence of a 200 carrying
    // Administrator-scoped rows.
    expect(res.status()).toBeGreaterThanOrEqual(500);
  });
});

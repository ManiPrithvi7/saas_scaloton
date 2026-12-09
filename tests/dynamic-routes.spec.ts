import { test, expect } from "@playwright/test";
import { signUp } from "./helpers/sign-up";

test.describe("dynamic dashboard routes", () => {
  test("invalid slug returns 404", async ({ page }) => {
    await signUp(page);
    const res = await page.goto("/dashboard/sales/not-a-real-doctype");
    expect(res?.status()).toBe(404);
  });

  test("core list route renders via dynamic segment", async ({ page }) => {
    await signUp(page);
    await page.goto("/dashboard/sales/sales-order");
    await expect(page.getByRole("heading", { name: "Sales Orders" })).toBeVisible();
  });

  test("modules API returns registry shape", async ({ page }) => {
    await signUp(page);
    const res = await page.request.get("/api/erpnext/modules");
    expect(res.ok()).toBeTruthy();
    const json = await res.json();
    expect(Array.isArray(json.modules)).toBe(true);
    expect(Array.isArray(json.lookupHelpers)).toBe(true);
    expect(json.lookupHelpers.some((h: { name: string }) => h.name === "Company")).toBe(true);

    const sales = json.modules.find((m: { slug: string }) => m.slug === "sales");
    expect(sales).toBeTruthy();
    expect(sales.doctypes.some((d: { slug: string }) => d.slug === "sales-order")).toBe(true);
  });
});

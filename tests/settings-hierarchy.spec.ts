import { test, expect } from "@playwright/test";
import { signUp } from "./helpers/sign-up";

test.describe("settings hierarchy", () => {
  test("settings index lands on the modules tree", async ({ page }) => {
    await signUp(page);
    await page.goto("/dashboard/settings");
    await expect(page).toHaveURL(/\/dashboard\/settings\/modules$/);
    await expect(page.getByRole("heading", { name: "Modules" })).toBeVisible();
  });

  test("module card drills into the entity list with breadcrumbs", async ({ page }) => {
    await signUp(page);
    await page.goto("/dashboard/settings/modules");

    const sales = page.getByRole("main").getByRole("link", { name: "Sales", exact: true });
    await expect(sales).toBeVisible();
    await sales.click();

    await expect(page).toHaveURL(/\/dashboard\/settings\/modules\/sales$/);
    const crumb = page.getByRole("main").getByRole("navigation", { name: "Breadcrumb" });
    await expect(crumb).toContainText(/Settings/);
    await expect(crumb).toContainText(/Modules/);
    await expect(crumb.getByText("Sales")).toBeVisible();
  });

  test("an entity configures at the third level", async ({ page }) => {
    await signUp(page);
    await page.goto("/dashboard/settings/modules/sales");

    const configure = page.getByRole("link", { name: "Configure" }).first();
    await expect(configure).toBeVisible();
    await configure.click();

    await expect(page).toHaveURL(
      /\/dashboard\/settings\/modules\/sales\/entities\/[^/]+$/
    );
    await expect(page.getByRole("button", { name: "Save" })).toBeVisible();
  });

  test("old settings urls redirect to the tree", async ({ page }) => {
    await signUp(page);
    for (const path of [
      "/dashboard/settings/doctypes",
      "/dashboard/settings/custom-modules",
    ]) {
      const res = await page.request.get(path, { maxRedirects: 0 });
      expect(res.status()).toBeGreaterThanOrEqual(300);
      expect(res.status()).toBeLessThan(400);
      expect(res.headers().location).toBe("/dashboard/settings/modules");
    }
  });
});

import { test, expect } from "@playwright/test";
import { signUp } from "./helpers/sign-up";

const tablist = (page: import("@playwright/test").Page) =>
  page.getByRole("main").getByRole("tablist", { name: "Entity settings" });

async function openDefaultsTab(page: import("@playwright/test").Page) {
  await page.goto("/dashboard/settings/modules/sales/entities/customer");
  await expect(tablist(page)).toBeVisible();
  await tablist(page).getByRole("tab", { name: "Defaults" }).click();
  await expect(page.getByRole("heading", { name: "Defaults" })).toBeVisible();
}

test.describe("entity defaults", () => {
  test.beforeEach(async ({ page }) => {
    // The first hit on this route pays the dev-server compile cost.
    test.slow();
    await signUp(page);
  });

  test("company setup is shown as inherited, not as a value this screen owns", async ({ page }) => {
    await openDefaultsTab(page);
    const panel = page.getByRole("tabpanel");
    await expect(panel.getByText("Customer Group", { exact: true })).toBeVisible();
    await expect(panel.getByText("Used from company setup: Commercial")).toBeVisible();
  });

  test("a link default searches live ERP records through the parent entity", async ({ page }) => {
    await openDefaultsTab(page);
    const res = await page.request.get(
      "/api/erpnext/link-search?doctype=Customer%20Group&parentDoctype=Customer&q="
    );
    expect(res.status()).toBe(200);
    expect(Array.isArray((await res.json()).results)).toBe(true);
  });

  test("only the value chosen here is persisted; inherited keys stay untouched", async ({ page }) => {
    await openDefaultsTab(page);
    const panel = page.getByRole("tabpanel");

    await panel.getByRole("searchbox", { name: "Search fields" }).fill("Customer Type");
    await panel.getByRole("button", { name: "+ Customer Type" }).click();

    const row = panel.getByRole("listitem").filter({ hasText: "Customer Type" });
    const select = row.getByRole("combobox");
    // Index 0 is "No default"; take the first real option whatever it is called.
    const chosen = (await select.locator("option").nth(1).textContent()) ?? "";
    await select.selectOption({ index: 1 });

    await page.getByRole("button", { name: "Save" }).click();
    await expect(page.getByRole("button", { name: "Reset to defaults" })).toBeVisible();

    const saved = await page.request.get("/api/settings/doctypes/Customer");
    const body = (await saved.json()) as { defaultValues: Record<string, unknown> | null };
    expect(body.defaultValues).toEqual({ customer_type: chosen });
  });

  test("a doctype this session cannot read is not writable", async ({ page }) => {
    await openDefaultsTab(page);
    const res = await page.request.patch("/api/settings/doctypes/Not%20A%20Thing", {
      data: { listFields: ["name"] },
    });
    expect(res.status()).toBe(403);
  });
});

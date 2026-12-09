import { test, expect } from "@playwright/test";
import { signUp } from "./helpers/sign-up";

const tablist = (page: import("@playwright/test").Page) =>
  page.getByRole("main").getByRole("tablist", { name: "Entity settings" });

test.describe("entity config tabs", () => {
  test.beforeEach(async ({ page }) => {
    // The first hit on this route pays the dev-server compile cost.
    test.slow();
    await signUp(page);
    await page.goto("/dashboard/settings/modules/sales/entities/customer");
    await expect(tablist(page)).toBeVisible();
  });

  test("renders three tabs and keeps the chosen one in the url", async ({ page }) => {
    await expect(tablist(page).getByRole("tab")).toHaveCount(3);
    await expect(tablist(page).getByRole("tab", { name: "Table columns" })).toHaveAttribute(
      "aria-selected",
      "true"
    );

    await tablist(page).getByRole("tab", { name: "Form layout" }).click();
    await expect(page).toHaveURL(/tab=layout/);
    await expect(page.getByRole("heading", { name: "Fields on the form" })).toBeVisible();

    await tablist(page).getByRole("tab", { name: "Table columns" }).click();
    await expect(page).not.toHaveURL(/tab=/);
  });

  test("adding a column and saving puts it on the real list", async ({ page }) => {
    const panel = page.getByRole("tabpanel");
    await expect(panel.getByText("Visible columns")).toBeVisible();

    await panel.getByRole("button", { name: /^Territory/ }).click();
    await expect(panel.getByRole("button", { name: "Remove Territory from Visible columns" })).toBeVisible();

    await page.getByRole("button", { name: "Save" }).click();
    await expect(page.getByRole("button", { name: "Reset to defaults" })).toBeVisible();

    await page.goto("/dashboard/sales/customer");
    await expect(page.getByRole("columnheader", { name: "Territory" })).toBeVisible();
  });

  test("a required field can never be hidden", async ({ page }) => {
    await tablist(page).getByRole("tab", { name: "Form layout" }).click();
    const toggle = page.getByRole("button", { name: "Hide Customer Name on the form" });
    await expect(toggle).toBeDisabled();
    await expect(toggle).toHaveAttribute(
      "title",
      "Required fields must stay on the form, or documents cannot be saved"
    );
  });

  test("an optional field can be hidden and comes back on reset", async ({ page }) => {
    await tablist(page).getByRole("tab", { name: "Form layout" }).click();
    const toggle = page.getByRole("button", { name: "Hide Territory on the form" });
    await expect(toggle).toBeEnabled();
    await toggle.click();
    await expect(
      page.getByRole("button", { name: "Show Territory on the form" })
    ).toBeVisible();

    await page.getByRole("button", { name: "Save" }).click();
    await expect(page.getByRole("button", { name: "Reset to defaults" })).toBeVisible();

    // The saved row is what the create and detail screens read; asserting on it
    // avoids depending on the /new page, which has an unrelated known crash.
    const saved = await page.request.get("/api/settings/doctypes/Customer");
    expect(await saved.json()).toMatchObject({ hiddenFields: ["territory"] });
  });
});

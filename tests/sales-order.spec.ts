import { test, expect } from "@playwright/test";
import { signUp } from "./helpers/sign-up";
import type { CustomerDoc, ItemDoc, SalesOrderDoc } from "../src/types/erpnext-documents";

test("Sales Order smoke: upload→open via proxy→submit→cancel", async ({ page, context }) => {
  // Auth (MVP NextAuth credentials accepts any email/password)
  await signUp(page);

  // Skip if ERPNext is not reachable (avoids false negatives in local dev)
  const health = await page.request.get("/api/health/erpnext");
  if (!health.ok()) test.skip(true, "ERPNext health check failed");
  const healthJson = await health.json().catch(() => null);
  if (!healthJson || healthJson.ok !== true) test.skip(true, "ERPNext health check not OK");

  // Create minimal fixtures via our BFF routes (keeps the test deterministic).
  const customerName = `E2E Customer ${Date.now()}`;
  const customerRes = await page.request.post("/api/erpnext/customer", {
    data: {
      customer_name: customerName,
      customer_type: "Company",
    },
  });
  expect(customerRes.ok()).toBeTruthy();
  const customerJson = (await customerRes.json()) as CustomerDoc;
  const customerId = String(customerJson?.name ?? "");
  expect(customerId.length).toBeGreaterThan(0);

  const itemCode = `E2E-ITEM-${Date.now()}`;
  const itemRes = await page.request.post("/api/erpnext/item", {
    data: {
      item_code: itemCode,
      item_name: itemCode,
      item_group: "All Item Groups",
      stock_uom: "Nos",
      is_stock_item: 1,
    },
  });
  expect(itemRes.ok()).toBeTruthy();
  const itemJson = (await itemRes.json()) as ItemDoc;
  const itemId = String(itemJson?.name ?? "");
  expect(itemId.length).toBeGreaterThan(0);

  const today = new Date().toISOString().slice(0, 10);
  const soRes = await page.request.post("/api/erpnext/sales-order", {
    data: {
      customer: customerId,
      transaction_date: today,
      delivery_date: today,
      items: [{ item_code: itemId, qty: 1, rate: 100 }],
    },
  });
  expect(soRes.ok()).toBeTruthy();
  const soJson = (await soRes.json()) as SalesOrderDoc;
  const salesOrderId = String(soJson?.name ?? "");
  expect(salesOrderId.length).toBeGreaterThan(0);

  // Open DocDetail view (attachments + actions)
  await page.goto(`/dashboard/sales/sales-order/${encodeURIComponent(salesOrderId)}`);
  await expect(page.getByRole("heading")).toContainText(salesOrderId);

  // Upload attachment via UI (uses our /api/erpnext/upload route)
  const attachments = page.locator("section", { hasText: "Attachments" });
  await expect(attachments).toBeVisible();
  const fileInput = attachments.locator('input[type="file"]');
  await fileInput.setInputFiles({
    name: "smoke.txt",
    mimeType: "text/plain",
    buffer: Buffer.from(`hello from playwright ${Date.now()}`),
  });

  // Wait for the Open link to appear, then open through file proxy (new tab).
  const openLink = attachments.getByRole("link", { name: "Open" }).first();
  await expect(openLink).toBeVisible();

  const newTabPromise = context.waitForEvent("page");
  await openLink.click();
  const filePage = await newTabPromise;
  await filePage.waitForLoadState("domcontentloaded");
  expect(filePage.url()).toContain("/api/erpnext/file-proxy");
  await filePage.close();

  // Submit then Cancel
  await page.getByRole("button", { name: "Submit" }).click();
  await expect(page.getByText("Submitted")).toBeVisible();

  await page.getByRole("button", { name: "Cancel" }).click();
  await expect(page.getByText("Cancelled")).toBeVisible();
});


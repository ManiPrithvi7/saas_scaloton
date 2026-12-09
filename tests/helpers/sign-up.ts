import type { Page } from "@playwright/test";

const ALPHABET = "abcdefghijklmnopqrstuvwxyz0123456789";

/**
 * `userIdFromEmail` in src/lib/auth.ts derives the account id from the first 9
 * characters of the email, so the local part has to be random in that prefix —
 * a timestamp prefix would put every run of the hour in one organization.
 */
function uniqueLocalPart(): string {
  return Array.from({ length: 10 }, () => ALPHABET[Math.floor(Math.random() * ALPHABET.length)]).join(
    ""
  );
}

export async function signUp(page: Page) {
  const nonce = Math.random().toString(16).slice(2);
  const email = `${uniqueLocalPart()}@example.com`;
  const password = "password123";

  await page.goto("/signup");
  // A unique organization keeps each run's org-scoped config isolated.
  await page.getByLabel("Organization name").fill(`E2E Org ${nonce}`);
  await page.getByLabel("Your name", { exact: true }).fill("E2E User");
  await page.getByLabel("Email", { exact: true }).fill(email);
  await page.getByLabel("Password", { exact: true }).fill(password);
  await page.getByLabel("Confirm password").fill(password);
  await page.getByRole("button", { name: "Create account" }).click();
  await page.waitForURL("**/dashboard");
}

# Instructions

- Following Playwright test failed.
- Explain why, be concise, respect Playwright best practices.
- Provide a snippet of code with the fix, if possible.

# Test info

- Name: plain-language.spec.ts >> plain-language UI >> create form labels and placeholders are human words
- Location: tests/plain-language.spec.ts:77:7

# Error details

```
Error: page.goto: net::ERR_CONNECTION_REFUSED at http://localhost:3000/signup
Call log:
  - navigating to "http://localhost:3000/signup", waiting until "load"

```

# Test source

```ts
  1  | import type { Page } from "@playwright/test";
  2  | 
  3  | const ALPHABET = "abcdefghijklmnopqrstuvwxyz0123456789";
  4  | 
  5  | /**
  6  |  * `userIdFromEmail` in src/lib/auth.ts derives the account id from the first 9
  7  |  * characters of the email, so the local part has to be random in that prefix —
  8  |  * a timestamp prefix would put every run of the hour in one organization.
  9  |  */
  10 | function uniqueLocalPart(): string {
  11 |   return Array.from({ length: 10 }, () => ALPHABET[Math.floor(Math.random() * ALPHABET.length)]).join(
  12 |     ""
  13 |   );
  14 | }
  15 | 
  16 | export async function signUp(page: Page) {
  17 |   const nonce = Math.random().toString(16).slice(2);
  18 |   const email = `${uniqueLocalPart()}@example.com`;
  19 |   const password = "password123";
  20 | 
> 21 |   await page.goto("/signup");
     |              ^ Error: page.goto: net::ERR_CONNECTION_REFUSED at http://localhost:3000/signup
  22 |   // A unique organization keeps each run's org-scoped config isolated.
  23 |   await page.getByLabel("Organization name").fill(`E2E Org ${nonce}`);
  24 |   await page.getByLabel("Your name", { exact: true }).fill("E2E User");
  25 |   await page.getByLabel("Email", { exact: true }).fill(email);
  26 |   await page.getByLabel("Password", { exact: true }).fill(password);
  27 |   await page.getByLabel("Confirm password").fill(password);
  28 |   await page.getByRole("button", { name: "Create account" }).click();
  29 |   await page.waitForURL("**/dashboard");
  30 | }
  31 | 
```
import { test, expect } from "@playwright/test";
import { DEFAULT_COA_SEED } from "../src/lib/settings/coa-seed";

const VALID_ROOT_TYPES = new Set(["Asset", "Liability", "Equity", "Income", "Expense"]);

test.describe("default chart-of-accounts seed", () => {
  test("every seed account has a valid root_type and explicit parent group", () => {
    for (const acc of DEFAULT_COA_SEED) {
      expect(acc.account_name.trim().length, acc.account_name).toBeGreaterThan(0);
      expect(VALID_ROOT_TYPES.has(acc.root_type), `${acc.account_name} root_type`).toBe(true);
      expect(acc.parent_group.trim().length, `${acc.account_name} parent_group`).toBeGreaterThan(0);
    }
  });

  test("account names are unique", () => {
    const names = DEFAULT_COA_SEED.map((a) => a.account_name);
    expect(new Set(names).size).toBe(names.length);
  });

  test("includes the required high-risk system accounts", () => {
    const names = new Set(DEFAULT_COA_SEED.map((a) => a.account_name));
    for (const required of [
      "Payment Clearing Account",
      "Overseas Tax Payable",
      "Deferred Tax Asset",
      "Deferred Tax Liability",
      "Exchange Gain or Loss",
    ]) {
      expect(names.has(required), required).toBe(true);
    }
  });

  test("cost-of-goods accounts sit under Direct Expenses", () => {
    const cogs = DEFAULT_COA_SEED.filter((a) => a.account_type === "Cost of Goods Sold");
    expect(cogs.length).toBeGreaterThan(0);
    for (const acc of cogs) {
      expect(acc.parent_group).toBe("Direct Expenses");
      expect(acc.root_type).toBe("Expense");
    }
  });
});

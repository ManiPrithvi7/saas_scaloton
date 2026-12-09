/**
 * Default Chart of Accounts seeding for India-style ERPNext companies.
 *
 * ERPNext auto-creates a country chart of accounts when a Company is created.
 * This seeder layers the organization's custom ledger accounts on top of that
 * standard tree, attaching each one to an EXPLICIT standard parent group
 * (e.g. "Indirect Expenses") rather than guessing the first group under a
 * root_type — under the Indian CoA there are multiple groups per root_type
 * (Direct vs Indirect Expenses, etc.).
 */

import ERPNextClient from "@/lib/erpnext/client-factory";
import type { OrgErpSettings } from "@/lib/settings/erp-setup-shared";

export type AccountRootType = "Asset" | "Liability" | "Equity" | "Income" | "Expense";

export type CoaSeedAccount = {
  /** Leaf account name (company abbreviation is appended by ERPNext). */
  account_name: string;
  root_type: AccountRootType;
  /**
   * Standard ERPNext group account NAME to attach under (without the company
   * abbreviation suffix). Resolved at runtime to `${parent_group} - ${abbr}`,
   * with a fallback to the root group of `root_type` if the exact group is
   * missing in this company's template.
   */
  parent_group: string;
  /** ERPNext Account.account_type. Leave undefined for a plain ledger. */
  account_type?: string;
};

/**
 * Custom ledger accounts seeded on top of the standard country CoA.
 * Extend this list with any additional operational accounts the org needs.
 */
export const DEFAULT_COA_SEED: CoaSeedAccount[] = [
  // --- Assets ---------------------------------------------------------------
  { account_name: "Payment Clearing Account", root_type: "Asset", parent_group: "Current Assets" },
  { account_name: "Called-up Share Capital Not Paid", root_type: "Asset", parent_group: "Current Assets" },
  { account_name: "Deferred Tax Asset", root_type: "Asset", parent_group: "Current Assets", account_type: "Tax" },

  // --- Liabilities ----------------------------------------------------------
  { account_name: "Overseas Tax Payable", root_type: "Liability", parent_group: "Duties and Taxes", account_type: "Tax" },
  { account_name: "Deferred Tax Liability", root_type: "Liability", parent_group: "Current Liabilities", account_type: "Tax" },

  // --- Equity ---------------------------------------------------------------
  { account_name: "Owner's Capital", root_type: "Equity", parent_group: "Capital Account", account_type: "Equity" },

  // --- Income ---------------------------------------------------------------
  { account_name: "Consultant Revenue", root_type: "Income", parent_group: "Direct Income", account_type: "Income Account" },
  { account_name: "Interest Earned", root_type: "Income", parent_group: "Indirect Income", account_type: "Income Account" },

  // --- Direct Costs (Cost of Goods Sold) ------------------------------------
  { account_name: "Labor", root_type: "Expense", parent_group: "Direct Expenses", account_type: "Cost of Goods Sold" },
  { account_name: "Materials", root_type: "Expense", parent_group: "Direct Expenses", account_type: "Cost of Goods Sold" },
  { account_name: "Subcontractor", root_type: "Expense", parent_group: "Direct Expenses", account_type: "Cost of Goods Sold" },
  { account_name: "Job Costing", root_type: "Expense", parent_group: "Direct Expenses", account_type: "Cost of Goods Sold" },
  { account_name: "Merchandise", root_type: "Expense", parent_group: "Direct Expenses", account_type: "Cost of Goods Sold" },

  // --- Operational (Indirect) Expenses --------------------------------------
  { account_name: "Rent", root_type: "Expense", parent_group: "Indirect Expenses", account_type: "Expense Account" },
  { account_name: "Salaries", root_type: "Expense", parent_group: "Indirect Expenses", account_type: "Expense Account" },
  { account_name: "Advertising", root_type: "Expense", parent_group: "Indirect Expenses", account_type: "Expense Account" },
  { account_name: "Consultant Expense", root_type: "Expense", parent_group: "Indirect Expenses", account_type: "Expense Account" },
  { account_name: "Janitorial", root_type: "Expense", parent_group: "Indirect Expenses", account_type: "Expense Account" },
  { account_name: "Bad Debt", root_type: "Expense", parent_group: "Indirect Expenses", account_type: "Expense Account" },
  { account_name: "Utilities", root_type: "Expense", parent_group: "Indirect Expenses", account_type: "Expense Account" },
  { account_name: "Office Supplies", root_type: "Expense", parent_group: "Indirect Expenses", account_type: "Expense Account" },
  { account_name: "Travel", root_type: "Expense", parent_group: "Indirect Expenses", account_type: "Expense Account" },
  { account_name: "Insurance", root_type: "Expense", parent_group: "Indirect Expenses", account_type: "Expense Account" },
  { account_name: "Professional Fees", root_type: "Expense", parent_group: "Indirect Expenses", account_type: "Expense Account" },
  { account_name: "Repairs and Maintenance", root_type: "Expense", parent_group: "Indirect Expenses", account_type: "Expense Account" },
  { account_name: "Telephone and Internet", root_type: "Expense", parent_group: "Indirect Expenses", account_type: "Expense Account" },
  { account_name: "Bank Charges", root_type: "Expense", parent_group: "Indirect Expenses", account_type: "Expense Account" },
  { account_name: "Printing and Stationery", root_type: "Expense", parent_group: "Indirect Expenses", account_type: "Expense Account" },
  { account_name: "Software Subscriptions", root_type: "Expense", parent_group: "Indirect Expenses", account_type: "Expense Account" },
  { account_name: "Postage and Courier", root_type: "Expense", parent_group: "Indirect Expenses", account_type: "Expense Account" },
  { account_name: "Commission", root_type: "Expense", parent_group: "Indirect Expenses", account_type: "Expense Account" },
  { account_name: "Miscellaneous Expenses", root_type: "Expense", parent_group: "Indirect Expenses", account_type: "Expense Account" },

  // --- Other Expense (forex variance) ---------------------------------------
  { account_name: "Exchange Gain or Loss", root_type: "Expense", parent_group: "Indirect Expenses", account_type: "Expense Account" },
];

type AccountRow = { name?: string; lft?: number };

export type CoaSeedResult = {
  created: string[];
  skipped: string[];
  failed: { account: string; reason: string }[];
};

/** Resolve the ERPNext Account `name` of the parent group for a seed account. */
async function resolveParentName(
  company: string,
  account: CoaSeedAccount
): Promise<string | null> {
  // 1. Exact standard group name for this company (matched by account_name;
  //    ERPNext stores the name as "<account_name> - <abbr>").
  try {
    const { data } = await ERPNextClient.list<AccountRow>("Account", {
      filters: [
        ["company", "=", company],
        ["account_name", "=", account.parent_group],
        ["is_group", "=", 1],
      ],
      fields: ["name"],
      limit_page_length: 1,
    });
    if (data[0]?.name) return data[0].name;
  } catch {
    // fall through to root-group fallback
  }

  // 2. Fallback: the root group account for this root_type (smallest lft).
  try {
    const { data } = await ERPNextClient.list<AccountRow>("Account", {
      filters: [
        ["company", "=", company],
        ["root_type", "=", account.root_type],
        ["is_group", "=", 1],
      ],
      fields: ["name", "lft"],
      order_by: "lft asc",
      limit_page_length: 1,
    });
    if (data[0]?.name) return data[0].name;
  } catch {
    // ignore
  }

  return null;
}

function isDuplicate(err: unknown): boolean {
  const msg = err instanceof Error ? err.message : String(err);
  return /duplicate|already exists|DuplicateEntryError/i.test(msg);
}

/**
 * Idempotently create the org's custom ledger accounts under their standard
 * parent groups. Safe to re-run: existing accounts are skipped.
 */
export async function seedDefaultChartOfAccounts(
  settings: OrgErpSettings,
  accounts: CoaSeedAccount[] = DEFAULT_COA_SEED
): Promise<CoaSeedResult> {
  const company = settings.companyName?.trim();
  if (!company) {
    throw new Error("Company name is required before seeding the chart of accounts");
  }

  const currency = settings.defaultCurrency?.trim() || "INR";
  const result: CoaSeedResult = { created: [], skipped: [], failed: [] };

  for (const account of accounts) {
    const parent = await resolveParentName(company, account);
    if (!parent) {
      result.failed.push({
        account: account.account_name,
        reason: `No parent group "${account.parent_group}" or ${account.root_type} root group found`,
      });
      continue;
    }

    const payload: Record<string, unknown> = {
      account_name: account.account_name,
      company,
      parent_account: parent,
      root_type: account.root_type,
      is_group: 0,
      account_currency: currency,
    };
    if (account.account_type) payload.account_type = account.account_type;

    try {
      await ERPNextClient.create("Account", payload);
      result.created.push(account.account_name);
    } catch (err) {
      if (isDuplicate(err)) {
        result.skipped.push(account.account_name);
      } else {
        result.failed.push({
          account: account.account_name,
          reason: err instanceof Error ? err.message : "create failed",
        });
      }
    }
  }

  return result;
}

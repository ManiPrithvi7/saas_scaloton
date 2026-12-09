/** Registry of bank-file adapters, selected by the org's configured bank vendor. */

import type { BankFileAdapter } from "../types";
import { hdfcAdapter } from "./hdfc";
import { iciciAdapter } from "./icici";
import { sbiAdapter } from "./sbi";

const ADAPTERS: Record<string, BankFileAdapter> = {
  [hdfcAdapter.key]: hdfcAdapter,
  [iciciAdapter.key]: iciciAdapter,
  [sbiAdapter.key]: sbiAdapter,
};

export function getBankFileAdapter(key: string | null | undefined): BankFileAdapter | null {
  if (!key) return null;
  return ADAPTERS[key.trim().toLowerCase()] ?? null;
}

export function listBankFileAdapters(): { key: string; label: string }[] {
  return Object.values(ADAPTERS).map((a) => ({ key: a.key, label: a.label }));
}

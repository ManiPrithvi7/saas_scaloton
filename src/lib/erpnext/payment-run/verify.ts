/**
 * Pre-flight validation for payment-run rows and batches. Reuses the shared
 * IFSC / account-number rules so the dashboard, file export, and confirm step
 * all agree on what counts as payable.
 */

import { isValidAccountNumber, isValidIfsc } from "@/lib/erpnext/field-validation";
import type { PayableRow, PaymentBatchEntry } from "./types";

/** Compute the issues that block a payable row from being paid. */
export function payableRowIssues(row: {
  outstandingAmount: number;
  accountNumber: string | null;
  ifsc: string | null;
  bankAccount: string | null;
}): string[] {
  const issues: string[] = [];
  if (!(row.outstandingAmount > 0)) issues.push("No outstanding amount");
  if (!row.bankAccount) issues.push("Supplier has no bank account on file");
  if (!row.accountNumber) issues.push("Missing account number");
  else if (!isValidAccountNumber(row.accountNumber)) issues.push("Malformed account number");
  if (!row.ifsc) issues.push("Missing IFSC code");
  else if (!isValidIfsc(row.ifsc)) issues.push("Malformed IFSC code");
  return issues;
}

export function isRowPayable(row: PayableRow): boolean {
  return payableRowIssues(row).length === 0;
}

/** Validate every entry in a batch; returns per-entry error messages. */
export function validateBatchEntries(entries: PaymentBatchEntry[]): {
  valid: boolean;
  errors: Record<string, string>;
} {
  const errors: Record<string, string> = {};
  for (const entry of entries) {
    const issues = payableRowIssues({
      outstandingAmount: entry.amount,
      accountNumber: entry.accountNumber,
      ifsc: entry.ifsc,
      bankAccount: entry.payeeName ? "set" : null,
    });
    if (issues.length) errors[entry.invoice] = issues.join("; ");
  }
  return { valid: Object.keys(errors).length === 0, errors };
}

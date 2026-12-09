/**
 * Client/server-shared format validation for ERPNext fields.
 *
 * Currently focused on Indian Bank Account fields (IFSC, account number) so the
 * same rules gate both the document form and the NEFT payment-run pre-flight
 * check.
 */

import type { DocField, ErpDocument } from "@/types/erpnext-meta";

/** Indian IFSC: 4 letters, a 0, then 6 alphanumerics (e.g. HDFC0001234). */
export const IFSC_REGEX = /^[A-Z]{4}0[A-Z0-9]{6}$/;

/** Indian bank account numbers are 9-18 digits. */
export const ACCOUNT_NUMBER_REGEX = /^\d{9,18}$/;

export function isValidIfsc(value: string | null | undefined): boolean {
  return typeof value === "string" && IFSC_REGEX.test(value.trim().toUpperCase());
}

export function isValidAccountNumber(value: string | null | undefined): boolean {
  return typeof value === "string" && ACCOUNT_NUMBER_REGEX.test(value.trim());
}

const IFSC_FIELDNAMES = new Set(["ifsc", "ifsc_code", "branch_code"]);
const ACCOUNT_NUMBER_FIELDNAMES = new Set(["account_number", "bank_account_no"]);

/** Find the meta fieldname that holds the IFSC code, if present. */
export function findIfscFieldname(fields: DocField[]): string | null {
  const byName = fields.find((f) => IFSC_FIELDNAMES.has(f.fieldname));
  if (byName) return byName.fieldname;
  const byLabel = fields.find((f) => /ifsc/i.test(f.label ?? ""));
  return byLabel?.fieldname ?? null;
}

export function findAccountNumberFieldname(fields: DocField[]): string | null {
  const byName = fields.find((f) => ACCOUNT_NUMBER_FIELDNAMES.has(f.fieldname));
  if (byName) return byName.fieldname;
  const byLabel = fields.find((f) => /account\s*number/i.test(f.label ?? ""));
  return byLabel?.fieldname ?? null;
}

/**
 * Returns fieldname -> error message for format violations on the given doc.
 * Only validates populated values (does not force fields to be required).
 */
export function validateDocFieldFormats(
  doctype: string,
  doc: ErpDocument,
  fields: DocField[]
): Record<string, string> {
  const errors: Record<string, string> = {};
  if (doctype !== "Bank Account") return errors;

  const ifscField = findIfscFieldname(fields);
  if (ifscField) {
    const raw = doc[ifscField];
    if (typeof raw === "string" && raw.trim() && !isValidIfsc(raw)) {
      errors[ifscField] = "Invalid IFSC code (expected format: HDFC0001234)";
    }
  }

  const acctField = findAccountNumberFieldname(fields);
  if (acctField) {
    const raw = doc[acctField];
    if (typeof raw === "string" && raw.trim() && !isValidAccountNumber(raw)) {
      errors[acctField] = "Account number must be 9-18 digits";
    }
  }

  return errors;
}

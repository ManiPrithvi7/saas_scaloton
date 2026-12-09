import { test, expect } from "@playwright/test";
import {
  isValidAccountNumber,
  isValidIfsc,
  validateDocFieldFormats,
} from "../src/lib/erpnext/field-validation";
import type { DocField } from "../src/types/erpnext-meta";

test.describe("IFSC + account-number validation", () => {
  test("accepts well-formed IFSC codes (case-insensitive)", () => {
    expect(isValidIfsc("HDFC0001234")).toBe(true);
    expect(isValidIfsc("hdfc0001234")).toBe(true);
    expect(isValidIfsc("SBIN0125634")).toBe(true);
  });

  test("rejects malformed IFSC codes", () => {
    expect(isValidIfsc("HDFC1001234")).toBe(false); // 5th char must be 0
    expect(isValidIfsc("HDF0001234")).toBe(false); // too short prefix
    expect(isValidIfsc("")).toBe(false);
    expect(isValidIfsc(null)).toBe(false);
  });

  test("validates account-number length", () => {
    expect(isValidAccountNumber("123456789")).toBe(true);
    expect(isValidAccountNumber("123456789012345678")).toBe(true);
    expect(isValidAccountNumber("12345")).toBe(false);
    expect(isValidAccountNumber("12345678a")).toBe(false);
  });

  test("validateDocFieldFormats flags bad Bank Account fields", () => {
    const fields = [
      { fieldname: "branch_code", fieldtype: "Data", label: "IFSC Code" },
      { fieldname: "bank_account_no", fieldtype: "Data", label: "Account Number" },
    ] as unknown as DocField[];

    const errors = validateDocFieldFormats(
      "Bank Account",
      { branch_code: "BADIFSC", bank_account_no: "12" },
      fields
    );
    expect(errors.branch_code).toBeTruthy();
    expect(errors.bank_account_no).toBeTruthy();
  });

  test("validateDocFieldFormats is a no-op for other doctypes", () => {
    const fields = [
      { fieldname: "branch_code", fieldtype: "Data", label: "IFSC Code" },
    ] as unknown as DocField[];
    const errors = validateDocFieldFormats("Customer", { branch_code: "BADIFSC" }, fields);
    expect(Object.keys(errors)).toHaveLength(0);
  });
});

import { test, expect } from "@playwright/test";
import { payableRowIssues, validateBatchEntries } from "../src/lib/erpnext/payment-run/verify";
import type { PaymentBatchEntry } from "../src/lib/erpnext/payment-run/types";

test.describe("payment-run pre-flight validation", () => {
  test("a fully-detailed payable has no issues", () => {
    const issues = payableRowIssues({
      outstandingAmount: 1000,
      accountNumber: "123456789012",
      ifsc: "HDFC0001234",
      bankAccount: "Acme - HDFC",
    });
    expect(issues).toHaveLength(0);
  });

  test("flags missing bank account, account number, and IFSC", () => {
    const issues = payableRowIssues({
      outstandingAmount: 1000,
      accountNumber: null,
      ifsc: null,
      bankAccount: null,
    });
    expect(issues).toContain("Supplier has no bank account on file");
    expect(issues).toContain("Missing account number");
    expect(issues).toContain("Missing IFSC code");
  });

  test("flags malformed IFSC and zero amount", () => {
    const issues = payableRowIssues({
      outstandingAmount: 0,
      accountNumber: "123456789012",
      ifsc: "NOPE",
      bankAccount: "Acme - HDFC",
    });
    expect(issues).toContain("No outstanding amount");
    expect(issues).toContain("Malformed IFSC code");
  });

  test("validateBatchEntries rejects a batch with a bad entry", () => {
    const entries: PaymentBatchEntry[] = [
      {
        invoice: "PINV-0001",
        supplier: "Acme",
        payeeName: "Acme Pvt Ltd",
        accountNumber: "123456789012",
        ifsc: "HDFC0001234",
        amount: 500,
      },
      {
        invoice: "PINV-0002",
        supplier: "Beta",
        payeeName: "Beta LLP",
        accountNumber: "123456789012",
        ifsc: "BAD",
        amount: 250,
      },
    ];
    const { valid, errors } = validateBatchEntries(entries);
    expect(valid).toBe(false);
    expect(errors["PINV-0002"]).toBeTruthy();
    expect(errors["PINV-0001"]).toBeUndefined();
  });
});

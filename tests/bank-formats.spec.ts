import { test, expect } from "@playwright/test";
import {
  getBankFileAdapter,
  listBankFileAdapters,
} from "../src/lib/erpnext/payment-run/bank-formats/registry";
import type { PaymentBatch } from "../src/lib/erpnext/payment-run/types";

const batch: PaymentBatch = {
  company: "Acme Pvt Ltd",
  sourceBankAccount: "Acme Current - HDFC",
  sourceAccountNumber: "000111222333",
  corporateId: "CORP123",
  valueDate: "2026-01-15",
  reference: "PR-20260115-ABC",
  entries: [
    {
      invoice: "PINV-0001",
      supplier: "Beta",
      payeeName: "Beta LLP",
      accountNumber: "111122223333",
      ifsc: "HDFC0001234",
      amount: 1000.5,
      remarks: "PINV-0001",
    },
  ],
};

test.describe("bank-file adapters", () => {
  test("registry lists hdfc, icici, sbi", () => {
    const keys = listBankFileAdapters().map((a) => a.key).sort();
    expect(keys).toEqual(["hdfc", "icici", "sbi"]);
  });

  test("unknown format returns null", () => {
    expect(getBankFileAdapter("nope")).toBeNull();
    expect(getBankFileAdapter(null)).toBeNull();
  });

  test("HDFC CSV contains payee, account, IFSC, amount, dd/mm/yyyy date", () => {
    const out = getBankFileAdapter("hdfc")!.generate(batch);
    expect(out).toContain("NEFT");
    expect(out).toContain("Beta LLP");
    expect(out).toContain("111122223333");
    expect(out).toContain("HDFC0001234");
    expect(out).toContain("1000.50");
    expect(out).toContain("15/01/2026");
    expect(out).toContain("CORP123");
  });

  test("SBI file is pipe-delimited", () => {
    const out = getBankFileAdapter("sbi")!.generate(batch);
    expect(out).toContain("|");
    expect(out).toContain("HDFC0001234");
    expect(out).toContain("1000.50");
  });
});

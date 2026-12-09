/**
 * HDFC Bank corporate CMS / ENet bulk NEFT upload format (representative).
 *
 * NOTE: Column order and headers must be reconciled against the live HDFC ENet
 * "Bulk Upload" template for the customer's product code before production use.
 */

import type { BankFileAdapter, PaymentBatch } from "../types";
import { formatAmount, formatDateDdMmYyyy, toCsv } from "./csv";

const HEADERS = [
  "Transaction Type",
  "Beneficiary Name",
  "Beneficiary Account Number",
  "IFSC Code",
  "Amount",
  "Debit Account Number",
  "Payment Date",
  "Client Code",
  "Remarks",
];

export const hdfcAdapter: BankFileAdapter = {
  key: "hdfc",
  label: "HDFC Bank CMS",
  fileExtension: "csv",
  contentType: "text/csv",
  generate(batch: PaymentBatch): string {
    const date = formatDateDdMmYyyy(batch.valueDate);
    const rows = batch.entries.map((e) => [
      "NEFT",
      e.payeeName,
      e.accountNumber,
      e.ifsc,
      formatAmount(e.amount),
      batch.sourceAccountNumber ?? "",
      date,
      batch.corporateId ?? "",
      e.remarks ?? e.invoice,
    ]);
    return toCsv(HEADERS, rows);
  },
};

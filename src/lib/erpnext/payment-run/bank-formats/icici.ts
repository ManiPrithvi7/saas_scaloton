/**
 * ICICI Bank Corporate Internet Banking (CIB) / ENet bulk NEFT format (representative).
 *
 * NOTE: Reconcile against the customer's ICICI CIB upload template before production.
 */

import type { BankFileAdapter, PaymentBatch } from "../types";
import { formatAmount, formatDateDdMmYyyy, toCsv } from "./csv";

const HEADERS = [
  "Payment Type",
  "Beneficiary Name",
  "Beneficiary Account No",
  "IFSC",
  "Transaction Amount",
  "Debit Account No",
  "Value Date",
  "Corporate ID",
  "Narration",
];

export const iciciAdapter: BankFileAdapter = {
  key: "icici",
  label: "ICICI Corporate E-Net",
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

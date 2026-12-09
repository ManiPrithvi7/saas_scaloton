/**
 * SBI Corporate (e-CINB / Vyapaar) bulk NEFT upload format (representative).
 *
 * SBI typically uses a delimited text file rather than CSV. NOTE: reconcile the
 * delimiter, field order, and record/trailer rules against the customer's SBI
 * corporate template before production.
 */

import type { BankFileAdapter, PaymentBatch } from "../types";
import { formatAmount, formatDateDdMmYyyy } from "./csv";

const DELIMITER = "|";

export const sbiAdapter: BankFileAdapter = {
  key: "sbi",
  label: "SBI Corporate Business File",
  fileExtension: "txt",
  contentType: "text/plain",
  generate(batch: PaymentBatch): string {
    const date = formatDateDdMmYyyy(batch.valueDate);
    const lines = batch.entries.map((e) =>
      [
        "NEFT",
        batch.corporateId ?? "",
        batch.sourceAccountNumber ?? "",
        e.accountNumber,
        e.ifsc,
        e.payeeName,
        formatAmount(e.amount),
        date,
        e.remarks ?? e.invoice,
      ].join(DELIMITER)
    );
    return lines.join("\r\n") + "\r\n";
  },
};

/**
 * Shared types for the NEFT batch payment run (file-export pipeline).
 */

/** A single payable surfaced on the Payables Dashboard. */
export type PayableRow = {
  /** Purchase Invoice name. */
  invoice: string;
  supplier: string;
  supplierName: string;
  outstandingAmount: number;
  currency: string;
  dueDate: string | null;
  company: string;
  /** Resolved payee bank details (from the supplier's Bank Account master). */
  bankAccount: string | null;
  payeeName: string | null;
  accountNumber: string | null;
  ifsc: string | null;
  /** True when account number + IFSC are present and well-formed. */
  payable: boolean;
  /** Human-readable reasons the row cannot be paid (empty when payable). */
  issues: string[];
};

/** One line in a payment batch (validated, ready to write to a bank file). */
export type PaymentBatchEntry = {
  invoice: string;
  supplier: string;
  payeeName: string;
  accountNumber: string;
  ifsc: string;
  amount: number;
  remarks?: string;
};

/** A full payment batch destined for a bank file. */
export type PaymentBatch = {
  company: string;
  /** ERPNext Bank Account master used as the funding source. */
  sourceBankAccount: string;
  sourceAccountNumber?: string;
  corporateId?: string;
  /** yyyy-mm-dd value date for the NEFT transfers. */
  valueDate: string;
  /** Stable reference used as reference_no on the resulting Payment Entries. */
  reference: string;
  entries: PaymentBatchEntry[];
};

/** A bank-specific file generator. */
export interface BankFileAdapter {
  key: string;
  label: string;
  fileExtension: string;
  contentType: string;
  /** Serialize a batch into the bank's CMS/NEFT upload format. */
  generate(batch: PaymentBatch): string;
}

/** Result of confirming a batch (creating + submitting Payment Entries). */
export type ConfirmEntryResult = {
  invoice: string;
  status: "submitted" | "failed";
  paymentEntry?: string;
  error?: string;
};

/**
 * A batch line resolved against ERPNext. Payee details and amounts come from the
 * ERP records, never from the request body, so a caller cannot redirect or resize
 * a payment by editing the JSON it posts.
 */
export type ResolvedBatchEntry = {
  invoice: string;
  supplier: string;
  supplierName: string;
  amount: number;
  outstandingAmount: number;
  currency: string;
  payeeName: string | null;
  accountNumber: string | null;
  ifsc: string | null;
  bankAccount: string | null;
};

export type BatchValidation = {
  valid: boolean;
  errors: Record<string, string>;
  entries: ResolvedBatchEntry[];
  /** True when the batch reference is already attached to a live Payment Entry. */
  duplicateReference?: boolean;
  /** Bank Account number of the funding account, read from ERPNext. */
  sourceAccountNumber?: string | null;
};

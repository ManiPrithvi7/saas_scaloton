/**
 * Server-side payment-run helpers: gather payables with payee bank details and
 * post the resulting Payment Entries into ERPNext's immutable ledger.
 *
 * Every value that decides where money goes is re-read from ERPNext here. The
 * request body contributes only which invoices to pay and how much of each; the
 * supplier, company, outstanding balance and payee account come from ERP.
 */

import type { ERPNextClientInstance, ListParams } from "@/lib/erpnext/client";
import { invalidateDocCacheForDocument } from "@/lib/erpnext/cache";
import { docCompany } from "@/lib/erpnext/org-scope";
import { payableRowIssues } from "./verify";
import type {
  BatchValidation,
  ConfirmEntryResult,
  PayableRow,
  PaymentBatch,
  ResolvedBatchEntry,
} from "./types";

type PurchaseInvoiceRow = {
  name: string;
  docstatus?: number;
  supplier?: string;
  supplier_name?: string;
  outstanding_amount?: number;
  currency?: string;
  due_date?: string | null;
  company?: string;
};

type BankAccountRow = {
  name: string;
  party?: string;
  account_name?: string;
  bank_account_no?: string;
  branch_code?: string;
  is_default?: number | boolean;
  company?: string;
};

export type FetchPayablesOptions = {
  company?: string;
  /** Only include invoices due on or before this yyyy-mm-dd date. */
  dueBefore?: string;
  limit?: number;
};

export async function fetchPayables(
  client: ERPNextClientInstance,
  opts: FetchPayablesOptions = {}
): Promise<PayableRow[]> {
  const filters: unknown[][] = [
    ["docstatus", "=", 1],
    ["outstanding_amount", ">", 0],
  ];
  if (opts.company) filters.push(["company", "=", opts.company]);
  if (opts.dueBefore) filters.push(["due_date", "<=", opts.dueBefore]);

  const { data: invoices } = await client.list<PurchaseInvoiceRow>("Purchase Invoice", {
    filters: filters as ListParams["filters"],
    fields: [
      "name",
      "supplier",
      "supplier_name",
      "outstanding_amount",
      "currency",
      "due_date",
      "company",
    ],
    order_by: "due_date asc",
    limit_page_length: Math.min(opts.limit ?? 100, 100),
  });

  const suppliers = [...new Set(invoices.map((i) => i.supplier).filter(Boolean) as string[])];
  const bankBySupplier = new Map<string, BankAccountRow>();

  if (suppliers.length) {
    const { data: banks } = await client.list<BankAccountRow>("Bank Account", {
      filters: [
        ["party_type", "=", "Supplier"],
        ["party", "in", suppliers],
      ] as unknown as ListParams["filters"],
      fields: ["name", "party", "account_name", "bank_account_no", "branch_code", "is_default"],
      limit_page_length: 500,
    });
    for (const b of banks) {
      if (!b.party) continue;
      const existing = bankBySupplier.get(b.party);
      // Prefer the supplier's default bank account.
      if (!existing || b.is_default) bankBySupplier.set(b.party, b);
    }
  }

  return invoices.map((inv) => {
    const bank = inv.supplier ? bankBySupplier.get(inv.supplier) : undefined;
    const accountNumber = bank?.bank_account_no ?? null;
    const ifsc = bank?.branch_code ?? null;
    const outstandingAmount = Number(inv.outstanding_amount ?? 0);
    const issues = payableRowIssues({
      outstandingAmount,
      accountNumber,
      ifsc,
      bankAccount: bank?.name ?? null,
    });
    return {
      invoice: inv.name,
      supplier: inv.supplier ?? "",
      supplierName: inv.supplier_name ?? inv.supplier ?? "",
      outstandingAmount,
      currency: inv.currency ?? "INR",
      dueDate: inv.due_date ?? null,
      company: inv.company ?? opts.company ?? "",
      bankAccount: bank?.name ?? null,
      payeeName: bank?.account_name ?? inv.supplier_name ?? null,
      accountNumber,
      ifsc,
      payable: issues.length === 0,
      issues,
    };
  });
}

async function supplierBank(
  client: ERPNextClientInstance,
  supplier: string,
  cache: Map<string, BankAccountRow | null>
): Promise<BankAccountRow | null> {
  if (cache.has(supplier)) return cache.get(supplier) ?? null;
  const { data } = await client.list<BankAccountRow>("Bank Account", {
    filters: [
      ["party_type", "=", "Supplier"],
      ["party", "=", supplier],
    ] as unknown as ListParams["filters"],
    fields: ["name", "party", "account_name", "bank_account_no", "branch_code", "is_default"],
    limit_page_length: 50,
  });
  let best: BankAccountRow | null = null;
  for (const bank of data) {
    if (!best || bank.is_default) best = bank;
  }
  cache.set(supplier, best);
  return best;
}

export type ValidateBatchOptions = {
  /** Reject rows whose supplier has no usable bank account on file. */
  requirePayeeDetails?: boolean;
};

/**
 * Resolve and authorize every line of a batch against ERPNext before any write.
 *
 * Checks, per line: invoice exists, is submitted, belongs to the caller's
 * company, has the claimed supplier, is still outstanding, and the requested
 * amount does not exceed what is owed. The batch reference is rejected outright
 * if a live Payment Entry already carries it, so a retried confirmation cannot
 * pay the same invoices twice.
 */
export async function validatePaymentBatch(
  client: ERPNextClientInstance,
  batch: PaymentBatch,
  company: string,
  opts: ValidateBatchOptions = {}
): Promise<BatchValidation> {
  const entries: ResolvedBatchEntry[] = [];
  const errors: Record<string, string> = {};
  const failAll = (message: string): BatchValidation => {
    for (const entry of batch.entries) errors[entry.invoice] = message;
    return { valid: false, errors, entries };
  };

  if (!company) return failAll("No company is configured for this organization");
  if (batch.company?.trim() && batch.company.trim() !== company) {
    return failAll("Batch company does not match your organization");
  }
  if (!batch.reference?.trim()) return failAll("Batch reference is required");
  if (!batch.valueDate?.trim()) return failAll("Value date is required");
  if (!batch.sourceBankAccount?.trim()) return failAll("Source bank account is required");

  let sourceAccountNumber: string | null = null;
  try {
    const bank = await client.get<BankAccountRow>("Bank Account", batch.sourceBankAccount);
    if (docCompany(bank) !== company) {
      return failAll("Source bank account does not belong to your company");
    }
    sourceAccountNumber = bank.bank_account_no ?? null;
  } catch {
    return failAll("Source bank account not found");
  }

  const { data: existing } = await client.list<{ name: string }>("Payment Entry", {
    filters: [
      ["reference_no", "=", batch.reference],
      ["docstatus", "<", 2],
    ] as unknown as ListParams["filters"],
    fields: ["name"],
    limit_page_length: 1,
  });
  if (existing.length > 0) {
    for (const entry of batch.entries) {
      errors[entry.invoice] = "This batch reference has already been confirmed";
    }
    return { valid: false, errors, entries, duplicateReference: true, sourceAccountNumber };
  }

  const bankBySupplier = new Map<string, BankAccountRow | null>();
  const seen = new Set<string>();

  for (const entry of batch.entries) {
    const invoice = entry.invoice?.trim();
    if (!invoice) {
      errors[entry.invoice ?? "(missing)"] = "Invoice name is required";
      continue;
    }
    if (seen.has(invoice)) {
      errors[invoice] = "Invoice appears more than once in the batch";
      continue;
    }
    seen.add(invoice);

    try {
      const inv = await client.get<PurchaseInvoiceRow>("Purchase Invoice", invoice);
      if ((inv.docstatus ?? 0) !== 1) {
        errors[invoice] = "Invoice is not submitted";
        continue;
      }
      if (docCompany(inv) !== company) {
        errors[invoice] = "Invoice belongs to another company";
        continue;
      }
      if (!entry.supplier?.trim() || entry.supplier !== inv.supplier) {
        errors[invoice] = "Supplier does not match the invoice";
        continue;
      }
      const outstanding = Number(inv.outstanding_amount ?? 0);
      if (!(outstanding > 0)) {
        errors[invoice] = "Invoice has no outstanding amount";
        continue;
      }
      const amount = Number(entry.amount);
      if (!(amount > 0)) {
        errors[invoice] = "Payment amount must be positive";
        continue;
      }
      if (amount > outstanding + 0.01) {
        errors[invoice] = "Payment amount exceeds the outstanding balance";
        continue;
      }

      const resolved: ResolvedBatchEntry = {
        invoice,
        supplier: inv.supplier ?? entry.supplier,
        supplierName: inv.supplier_name ?? inv.supplier ?? entry.supplier,
        amount,
        outstandingAmount: outstanding,
        currency: inv.currency ?? "INR",
        payeeName: entry.payeeName ?? inv.supplier_name ?? null,
        accountNumber: entry.accountNumber ?? null,
        ifsc: entry.ifsc ?? null,
        bankAccount: null,
      };

      if (opts.requirePayeeDetails) {
        const bank = await supplierBank(client, resolved.supplier, bankBySupplier);
        resolved.bankAccount = bank?.name ?? null;
        resolved.payeeName = bank?.account_name ?? inv.supplier_name ?? null;
        resolved.accountNumber = bank?.bank_account_no ?? null;
        resolved.ifsc = bank?.branch_code ?? null;
        const issues = payableRowIssues({
          outstandingAmount: amount,
          accountNumber: resolved.accountNumber,
          ifsc: resolved.ifsc,
          bankAccount: resolved.bankAccount,
        });
        if (issues.length) {
          errors[invoice] = issues.join("; ");
          continue;
        }
      }

      entries.push(resolved);
    } catch (err) {
      errors[invoice] = client.parseError(err).message;
    }
  }

  return {
    valid: Object.keys(errors).length === 0,
    errors,
    entries,
    sourceAccountNumber,
  };
}

/**
 * Create + submit a Payment Entry per validated batch line, clearing the
 * Purchase Invoice against the source Bank account. Uses ERPNext's canonical
 * get_payment_entry helper so all double-entry/GL logic stays in ERPNext.
 */
export async function createPaymentEntriesForBatch(
  client: ERPNextClientInstance,
  batch: PaymentBatch,
  entries: ResolvedBatchEntry[]
): Promise<ConfirmEntryResult[]> {
  const results: ConfirmEntryResult[] = [];

  for (const entry of entries) {
    try {
      const pe = await client.postMethodPath<Record<string, unknown>>(
        "erpnext.accounts.doctype.payment_entry.payment_entry.get_payment_entry",
        {
          dt: "Purchase Invoice",
          dn: entry.invoice,
          party_amount: entry.amount,
          bank_account: batch.sourceBankAccount,
          reference_date: batch.valueDate,
        }
      );
      if (!pe || typeof pe !== "object") {
        throw new Error("Could not build payment entry from invoice");
      }
      pe.reference_no = batch.reference;
      pe.reference_date = batch.valueDate;

      const created = await client.create<{ name?: string }>("Payment Entry", pe);
      const peName = created?.name;
      if (!peName) throw new Error("Payment Entry was not created");
      invalidateDocCacheForDocument("Payment Entry", peName);

      await client.submitDocument("Payment Entry", peName);
      invalidateDocCacheForDocument("Payment Entry", peName);
      results.push({ invoice: entry.invoice, status: "submitted", paymentEntry: peName });
    } catch (err) {
      const { message } = client.parseError(err);
      results.push({ invoice: entry.invoice, status: "failed", error: message });
    }
  }

  return results;
}

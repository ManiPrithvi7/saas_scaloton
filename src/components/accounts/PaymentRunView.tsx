"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { toast } from "sonner";
import { PageHeader } from "@/components/ui/PageHeader";
import { SectionCard } from "@/components/ui/SectionCard";
import { LinkFieldSearch } from "@/components/erp/LinkFieldSearch";
import { erpFetch } from "@/lib/erpnext/erp-fetch";
import { listBankFileAdapters } from "@/lib/erpnext/payment-run/bank-formats/registry";
import type {
  ConfirmEntryResult,
  PayableRow,
  PaymentBatch,
  PaymentBatchEntry,
} from "@/lib/erpnext/payment-run/types";

const BANK_FORMATS = listBankFileAdapters();

function today(): string {
  return new Date().toISOString().slice(0, 10);
}

function formatMoney(amount: number, currency: string): string {
  try {
    return new Intl.NumberFormat("en-IN", { style: "currency", currency }).format(amount);
  } catch {
    return `${currency} ${amount.toFixed(2)}`;
  }
}

export function PaymentRunView() {
  const [rows, setRows] = useState<PayableRow[]>([]);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Filters
  const [company, setCompany] = useState("");
  const [dueBefore, setDueBefore] = useState("");

  // Batch config
  const [bankFormat, setBankFormat] = useState(BANK_FORMATS[0]?.key ?? "");
  const [sourceBankAccount, setSourceBankAccount] = useState("");
  const [sourceAccountNumber, setSourceAccountNumber] = useState("");
  const [corporateId, setCorporateId] = useState("");
  const [valueDate, setValueDate] = useState(today());

  const [generating, setGenerating] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const [confirmResults, setConfirmResults] = useState<ConfirmEntryResult[] | null>(null);

  // Prefill batch config from accounting preferences when available (Phase 6).
  useEffect(() => {
    void (async () => {
      try {
        const res = await fetch("/api/settings/accounting-preferences", { credentials: "same-origin" });
        if (!res.ok) return;
        const json = (await res.json()) as {
          settings?: { bankFormat?: string; corporateId?: string; defaultBankAccount?: string };
        };
        const s = json.settings;
        if (s?.bankFormat) setBankFormat(s.bankFormat);
        if (s?.corporateId) setCorporateId(s.corporateId);
        if (s?.defaultBankAccount) setSourceBankAccount(s.defaultBankAccount);
      } catch {
        // preferences not available yet — fall back to manual entry
      }
    })();
  }, []);

  const loadPayables = useCallback(async () => {
    setLoading(true);
    setError(null);
    setConfirmResults(null);
    try {
      const params = new URLSearchParams();
      if (company.trim()) params.set("company", company.trim());
      if (dueBefore) params.set("due_before", dueBefore);
      const res = await erpFetch(`/api/erpnext/payment-run/payables?${params}`);
      const json = (await res.json()) as { rows?: PayableRow[]; error?: string };
      if (!res.ok) throw new Error(json.error ?? "Failed to load payables");
      setRows(json.rows ?? []);
      setSelected(new Set());
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
      setRows([]);
    } finally {
      setLoading(false);
    }
  }, [company, dueBefore]);

  useEffect(() => {
    void loadPayables();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const payableRows = useMemo(() => rows.filter((r) => r.payable), [rows]);

  const toggleRow = (invoice: string) => {
    setSelected((prev) => {
      const next = new Set(prev);
      if (next.has(invoice)) next.delete(invoice);
      else next.add(invoice);
      return next;
    });
  };

  const toggleAll = () => {
    setSelected((prev) =>
      prev.size === payableRows.length
        ? new Set()
        : new Set(payableRows.map((r) => r.invoice))
    );
  };

  const selectedRows = useMemo(
    () => rows.filter((r) => selected.has(r.invoice) && r.payable),
    [rows, selected]
  );

  const totalSelected = useMemo(
    () => selectedRows.reduce((sum, r) => sum + r.outstandingAmount, 0),
    [selectedRows]
  );

  const currency = rows[0]?.currency ?? "INR";

  const buildBatch = (): PaymentBatch | null => {
    if (!sourceBankAccount.trim()) {
      toast.error("Select the source bank account first.");
      return null;
    }
    if (selectedRows.length === 0) {
      toast.error("Select at least one payable.");
      return null;
    }
    const entries: PaymentBatchEntry[] = selectedRows.map((r) => ({
      invoice: r.invoice,
      supplier: r.supplier,
      payeeName: r.payeeName ?? r.supplierName,
      accountNumber: r.accountNumber ?? "",
      ifsc: r.ifsc ?? "",
      amount: r.outstandingAmount,
      remarks: r.invoice,
    }));
    const reference = `PR-${valueDate.replace(/-/g, "")}-${Date.now().toString(36).toUpperCase()}`;
    return {
      company: selectedRows[0]?.company ?? company.trim(),
      sourceBankAccount: sourceBankAccount.trim(),
      sourceAccountNumber: sourceAccountNumber.trim() || undefined,
      corporateId: corporateId.trim() || undefined,
      valueDate,
      reference,
      entries,
    };
  };

  const generateFile = async () => {
    const batch = buildBatch();
    if (!batch) return;
    setGenerating(true);
    try {
      const res = await fetch("/api/erpnext/payment-run/file", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        credentials: "same-origin",
        body: JSON.stringify({ bankFormat, batch }),
      });
      if (!res.ok) {
        const json = (await res.json().catch(() => ({}))) as { error?: string };
        throw new Error(json.error ?? "File generation failed");
      }
      const blob = await res.blob();
      const disposition = res.headers.get("Content-Disposition") ?? "";
      const match = /filename="([^"]+)"/.exec(disposition);
      const filename = match?.[1] ?? `neft-${bankFormat}.csv`;
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = filename;
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
      toast.success(`Generated ${filename} (${batch.entries.length} payments).`);
    } catch (e) {
      toast.error(e instanceof Error ? e.message : String(e));
    } finally {
      setGenerating(false);
    }
  };

  const confirmPayments = async () => {
    const batch = buildBatch();
    if (!batch) return;
    if (
      !window.confirm(
        `Post ${batch.entries.length} Payment Entries totalling ${formatMoney(totalSelected, currency)}? ` +
          "This creates submitted, immutable ledger entries in ERPNext."
      )
    ) {
      return;
    }
    setConfirming(true);
    setConfirmResults(null);
    try {
      const res = await fetch("/api/erpnext/payment-run/confirm", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        credentials: "same-origin",
        body: JSON.stringify({ batch }),
      });
      const json = (await res.json()) as {
        results?: ConfirmEntryResult[];
        summary?: { submitted: number; failed: number };
        error?: string;
      };
      if (!res.ok) throw new Error(json.error ?? "Confirm failed");
      setConfirmResults(json.results ?? []);
      const s = json.summary;
      if (s) {
        toast[s.failed ? "warning" : "success"](
          `${s.submitted} payment(s) posted${s.failed ? `, ${s.failed} failed` : ""}.`
        );
      }
      await loadPayables();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : String(e));
    } finally {
      setConfirming(false);
    }
  };

  return (
    <div className="space-y-6">
      <PageHeader
        title="Payment Run"
        description="Select unpaid supplier bills and tax liabilities, export a bank NEFT/CMS file, then post the cleared payments to the ledger."
      />

      <SectionCard title="Batch configuration">
        <div className="grid grid-cols-1 gap-4 md:grid-cols-2 lg:grid-cols-3">
          <div>
            <label className="mb-1 block text-sm font-medium">Corporate bank vendor</label>
            <select
              className="fo-input w-full"
              value={bankFormat}
              onChange={(e) => setBankFormat(e.target.value)}
            >
              {BANK_FORMATS.map((f) => (
                <option key={f.key} value={f.key}>
                  {f.label}
                </option>
              ))}
            </select>
          </div>
          <div>
            <label className="mb-1 block text-sm font-medium">Source bank account</label>
            <LinkFieldSearch
              linkDoctype="Bank Account"
              parentDoctype="Bank Account"
              value={sourceBankAccount}
              onChange={setSourceBankAccount}
            />
          </div>
          <div>
            <label className="mb-1 block text-sm font-medium">Debit account number</label>
            <input
              className="fo-input w-full"
              value={sourceAccountNumber}
              onChange={(e) => setSourceAccountNumber(e.target.value)}
              placeholder="Funding account number"
            />
          </div>
          <div>
            <label className="mb-1 block text-sm font-medium">Corporate ID / client code</label>
            <input
              className="fo-input w-full"
              value={corporateId}
              onChange={(e) => setCorporateId(e.target.value)}
            />
          </div>
          <div>
            <label className="mb-1 block text-sm font-medium">Value date</label>
            <input
              type="date"
              className="fo-input w-full"
              value={valueDate}
              onChange={(e) => setValueDate(e.target.value)}
            />
          </div>
        </div>
      </SectionCard>

      <SectionCard title="Payables">
        <div className="mb-4 flex flex-wrap items-end gap-3">
          <div>
            <label className="mb-1 block text-xs font-medium text-[var(--text-secondary)]">Company</label>
            <input
              className="fo-input"
              value={company}
              onChange={(e) => setCompany(e.target.value)}
              placeholder="All companies"
            />
          </div>
          <div>
            <label className="mb-1 block text-xs font-medium text-[var(--text-secondary)]">Due on or before</label>
            <input
              type="date"
              className="fo-input"
              value={dueBefore}
              onChange={(e) => setDueBefore(e.target.value)}
            />
          </div>
          <button
            type="button"
            onClick={() => void loadPayables()}
            disabled={loading}
            className="fo-btn fo-btn-secondary text-sm disabled:opacity-50"
          >
            {loading ? "Loading…" : "Refresh"}
          </button>
        </div>

        {error ? <p className="mb-3 text-sm text-[var(--danger)]">{error}</p> : null}

        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead>
              <tr className="border-b border-[var(--border)] text-left text-[var(--text-secondary)]">
                <th className="p-2">
                  <input
                    type="checkbox"
                    aria-label="Select all payable rows"
                    checked={payableRows.length > 0 && selected.size === payableRows.length}
                    onChange={toggleAll}
                    disabled={payableRows.length === 0}
                  />
                </th>
                <th className="p-2">Invoice</th>
                <th className="p-2">Supplier</th>
                <th className="p-2">Due</th>
                <th className="p-2 text-right">Outstanding</th>
                <th className="p-2">Bank details</th>
              </tr>
            </thead>
            <tbody>
              {rows.length === 0 && !loading ? (
                <tr>
                  <td colSpan={6} className="p-6 text-center text-[var(--text-tertiary)]">
                    No outstanding payables found.
                  </td>
                </tr>
              ) : null}
              {rows.map((r) => {
                const isSelected = selected.has(r.invoice);
                return (
                  <tr
                    key={r.invoice}
                    className={
                      "border-b border-[var(--border)] " +
                      (!r.payable ? "bg-[color-mix(in_srgb,var(--danger)_8%,transparent)]" : "")
                    }
                  >
                    <td className="p-2">
                      <input
                        type="checkbox"
                        aria-label={`Select ${r.invoice}`}
                        checked={isSelected}
                        disabled={!r.payable}
                        onChange={() => toggleRow(r.invoice)}
                      />
                    </td>
                    <td className="p-2 font-medium">{r.invoice}</td>
                    <td className="p-2">{r.supplierName}</td>
                    <td className="p-2">{r.dueDate ?? "—"}</td>
                    <td className="p-2 text-right">{formatMoney(r.outstandingAmount, r.currency)}</td>
                    <td className="p-2">
                      {r.payable ? (
                        <span className="text-[var(--text-secondary)]">
                          {r.accountNumber} · {r.ifsc}
                        </span>
                      ) : (
                        <span className="text-[var(--danger)]">{r.issues.join("; ")}</span>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>

        <div className="mt-4 flex flex-wrap items-center justify-between gap-3 border-t border-[var(--border)] pt-4">
          <p className="text-sm text-[var(--text-secondary)]">
            {selectedRows.length} selected · {formatMoney(totalSelected, currency)}
          </p>
          <div className="flex gap-2">
            <button
              type="button"
              onClick={() => void generateFile()}
              disabled={generating || selectedRows.length === 0}
              className="fo-btn fo-btn-secondary text-sm disabled:opacity-50"
            >
              {generating ? "Generating…" : "Generate NEFT file"}
            </button>
            <button
              type="button"
              onClick={() => void confirmPayments()}
              disabled={confirming || selectedRows.length === 0}
              className="fo-btn fo-btn-primary text-sm disabled:opacity-50"
            >
              {confirming ? "Posting…" : "Confirm & post payments"}
            </button>
          </div>
        </div>
      </SectionCard>

      {confirmResults ? (
        <SectionCard title="Posting results">
          <ul className="space-y-1 text-sm">
            {confirmResults.map((r) => (
              <li key={r.invoice} className="flex items-center justify-between gap-3">
                <span className="font-medium">{r.invoice}</span>
                {r.status === "submitted" ? (
                  <span className="text-[var(--success)]">Posted · {r.paymentEntry}</span>
                ) : (
                  <span className="text-[var(--danger)]">{r.error}</span>
                )}
              </li>
            ))}
          </ul>
        </SectionCard>
      ) : null}
    </div>
  );
}

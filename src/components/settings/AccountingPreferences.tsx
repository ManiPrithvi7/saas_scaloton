"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { PageHeader } from "@/components/ui/PageHeader";
import { LoadingButton } from "@/components/ui/LoadingButton";
import { SectionCard } from "@/components/ui/SectionCard";
import { LinkFieldSearch } from "@/components/erp/LinkFieldSearch";
import { listBankFileAdapters } from "@/lib/erpnext/payment-run/bank-formats/registry";
import type { OrgAccountingPreferences } from "@/lib/settings/erp-setup-shared";

const BANK_FORMATS = listBankFileAdapters();

// GST output-tax ledgers live under Duties & Taxes (Liability). Restrict the
// CGST/SGST/IGST pickers to non-group liability accounts so finance heads can
// only map valid india_compliance tax ledgers.
const GST_ACCOUNT_FILTERS: Record<string, string | number | boolean> = {
  root_type: "Liability",
  is_group: 0,
};

export function AccountingPreferences() {
  const router = useRouter();
  const [form, setForm] = useState<OrgAccountingPreferences>({});
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);

  useEffect(() => {
    void (async () => {
      setLoading(true);
      const res = await fetch("/api/settings/accounting-preferences", { credentials: "same-origin" });
      const json = (await res.json()) as { settings?: OrgAccountingPreferences; error?: string };
      if (res.ok && json.settings) setForm(json.settings);
      else setError(json.error ?? "Could not load preferences");
      setLoading(false);
    })();
  }, []);

  const set = <K extends keyof OrgAccountingPreferences>(key: K, value: OrgAccountingPreferences[K]) => {
    setForm((f) => ({ ...f, [key]: value }));
    setSaved(false);
  };

  const save = async () => {
    setSaving(true);
    setError(null);
    setSaved(false);
    const res = await fetch("/api/settings/accounting-preferences", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      credentials: "same-origin",
      body: JSON.stringify(form),
    });
    const json = (await res.json()) as { settings?: OrgAccountingPreferences; error?: string };
    setSaving(false);
    if (!res.ok) {
      setError(json.error ?? "Save failed");
      return;
    }
    if (json.settings) setForm(json.settings);
    setSaved(true);
    router.refresh();
  };

  const header = (
    <PageHeader
      title="Accounting & Module Preferences"
      description="Manage your financial ledger defaults, corporate banking payout profiles, and local compliance configurations."
    />
  );

  if (loading) {
    return (
      <div>
        {header}
        <p className="text-sm text-[var(--text-secondary)]">Loading preferences…</p>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      {header}

      <SectionCard
        title="Feature toggles"
        description="Enable advanced compliance sub-modules for this organization."
      >
        <div className="space-y-3">
          <Toggle
            label="Enable E-Invoicing"
            hint="Activates IRN/e-invoice validation on Sales Invoice submit (requires india_compliance)."
            checked={Boolean(form.enableEInvoicing)}
            onChange={(v) => set("enableEInvoicing", v)}
          />
          <Toggle
            label="Enable E-Way Bill engine"
            hint="Surfaces e-Way Bill generation on delivery and invoice documents."
            checked={Boolean(form.enableEWayBill)}
            onChange={(v) => set("enableEWayBill", v)}
          />
          <Toggle
            label="Track multi-currency / overseas operations"
            hint="Enables foreign-currency exchange gain/loss handling."
            checked={Boolean(form.trackMultiCurrency)}
            onChange={(v) => set("trackMultiCurrency", v)}
          />
        </div>
      </SectionCard>

      <SectionCard
        title="Transaction defaults"
        description="Default ledger accounts used to automate routine postings."
      >
        <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
          <LinkField
            label="Default bank account"
            doctype="Bank Account"
            value={form.defaultBankAccount ?? ""}
            onChange={(v) => set("defaultBankAccount", v)}
          />
          <LinkField
            label="Default payment clearing account"
            doctype="Account"
            value={form.defaultPaymentClearingAccount ?? ""}
            onChange={(v) => set("defaultPaymentClearingAccount", v)}
          />
          <LinkField
            label="CGST account"
            doctype="Account"
            value={form.cgstAccount ?? ""}
            onChange={(v) => set("cgstAccount", v)}
            filters={GST_ACCOUNT_FILTERS}
          />
          <LinkField
            label="SGST account"
            doctype="Account"
            value={form.sgstAccount ?? ""}
            onChange={(v) => set("sgstAccount", v)}
            filters={GST_ACCOUNT_FILTERS}
          />
          <LinkField
            label="IGST account"
            doctype="Account"
            value={form.igstAccount ?? ""}
            onChange={(v) => set("igstAccount", v)}
            filters={GST_ACCOUNT_FILTERS}
          />
        </div>
      </SectionCard>

      <SectionCard
        title="Bank file / NEFT CMS format"
        description="Selects which bank template the Payment Run file exporter uses."
      >
        <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
          <div>
            <label className="mb-1 block text-sm font-medium">Primary corporate bank vendor</label>
            <select
              className="fo-input w-full"
              value={form.bankFormat ?? BANK_FORMATS[0]?.key ?? ""}
              onChange={(e) => set("bankFormat", e.target.value)}
            >
              {BANK_FORMATS.map((f) => (
                <option key={f.key} value={f.key}>
                  {f.label}
                </option>
              ))}
            </select>
          </div>
          <div>
            <label className="mb-1 block text-sm font-medium">Corporate ID / client code</label>
            <input
              className="fo-input w-full"
              value={form.corporateId ?? ""}
              onChange={(e) => set("corporateId", e.target.value)}
              placeholder="Provided by your corporate bank"
            />
          </div>
        </div>
      </SectionCard>

      {error ? <p className="text-sm text-[var(--danger)]">{error}</p> : null}
      {saved ? <p className="text-sm text-[var(--success)]">Preferences saved.</p> : null}

      <LoadingButton
        type="button"
        onClick={save}
        loading={saving}
        loadingLabel="Saving…"
        className="fo-btn fo-btn-primary text-sm disabled:opacity-50"
      >
        Save preferences
      </LoadingButton>
    </div>
  );
}

function Toggle({
  label,
  hint,
  checked,
  onChange,
}: {
  label: string;
  hint?: string;
  checked: boolean;
  onChange: (v: boolean) => void;
}) {
  return (
    <label className="flex items-start gap-3">
      <input
        type="checkbox"
        className="mt-0.5 h-4 w-4 rounded border-[var(--border-strong)]"
        checked={checked}
        onChange={(e) => onChange(e.target.checked)}
      />
      <span>
        <span className="block text-sm font-medium text-[var(--text-primary)]">{label}</span>
        {hint ? <span className="block text-xs text-[var(--text-secondary)]">{hint}</span> : null}
      </span>
    </label>
  );
}

function LinkField({
  label,
  doctype,
  value,
  onChange,
  filters,
}: {
  label: string;
  doctype: string;
  value: string;
  onChange: (v: string) => void;
  filters?: Record<string, string | number | boolean>;
}) {
  return (
    <div>
      <label className="mb-1 block text-sm font-medium">{label}</label>
      <LinkFieldSearch
        linkDoctype={doctype}
        parentDoctype={doctype}
        value={value}
        onChange={onChange}
        filters={filters}
      />
    </div>
  );
}

"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import type { OrgErpSettings } from "@/lib/settings/erp-setup-shared";
import { PageHeader } from "@/components/ui/PageHeader";
import { LoadingButton } from "@/components/ui/LoadingButton";

const COUNTRIES = ["India", "United States", "United Kingdom", "United Arab Emirates", "Singapore"];

export function ErpSetupSettings() {
  const router = useRouter();
  const [form, setForm] = useState<OrgErpSettings>({});
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);
  const [seeding, setSeeding] = useState(false);
  const [seedMsg, setSeedMsg] = useState<string | null>(null);
  const [seedErr, setSeedErr] = useState<string | null>(null);

  useEffect(() => {
    void (async () => {
      setLoading(true);
      const res = await fetch("/api/settings/erp-setup", { credentials: "same-origin" });
      const json = (await res.json()) as { settings?: OrgErpSettings; error?: string };
      if (res.ok && json.settings) setForm(json.settings);
      else setError(json.error ?? "Could not load settings");
      setLoading(false);
    })();
  }, []);

  const patch = (key: keyof OrgErpSettings, value: string) => {
    setForm((f) => ({ ...f, [key]: value }));
    setSaved(false);
  };

  const save = async () => {
    setSaving(true);
    setError(null);
    setSaved(false);
    const res = await fetch("/api/settings/erp-setup", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      credentials: "same-origin",
      body: JSON.stringify(form),
    });
    const json = (await res.json()) as { settings?: OrgErpSettings; error?: string };
    setSaving(false);
    if (!res.ok) {
      setError(json.error ?? "Save failed");
      return;
    }
    if (json.settings) setForm(json.settings);
    setSaved(true);
    router.refresh();
  };

  const seedAccounts = async () => {
    setSeeding(true);
    setSeedErr(null);
    setSeedMsg(null);
    const res = await fetch("/api/settings/seed-accounts", {
      method: "POST",
      credentials: "same-origin",
    });
    const json = (await res.json()) as {
      result?: { created: string[]; skipped: string[]; failed: { account: string; reason: string }[] };
      error?: string;
    };
    setSeeding(false);
    if (!res.ok) {
      setSeedErr(json.error ?? "Seeding failed");
      return;
    }
    const r = json.result;
    if (r) {
      const parts = [`${r.created.length} created`, `${r.skipped.length} already existed`];
      if (r.failed.length) parts.push(`${r.failed.length} failed`);
      setSeedMsg(`Chart of accounts seeded: ${parts.join(", ")}.`);
    }
  };

  const header = (
    <PageHeader
      title="ERP Setup"
      description="Configure company defaults and master data used by forms (currency, customer group, territory, price list). Saving creates missing records in ERPNext."
    />
  );

  if (loading) {
    return (
      <div>
        {header}
        <p className="text-sm text-[var(--text-secondary)]">Loading ERP setup…</p>
      </div>
    );
  }

  return (
    <div>
      {header}
      <div className="fo-card space-y-6 p-6">
      <section className="space-y-4">
        <h3 className="text-sm font-semibold text-[var(--text-primary)]">Company</h3>
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          <Field label="Company name" value={form.companyName ?? ""} onChange={(v) => patch("companyName", v)} />
          <Field label="Abbreviation" value={form.companyAbbr ?? ""} onChange={(v) => patch("companyAbbr", v)} placeholder="e.g. ACME" />
          <div>
            <label className="block text-sm font-medium mb-1">Country</label>
            <select
              className="fo-input w-full"
              value={form.country ?? "India"}
              onChange={(e) => patch("country", e.target.value)}
            >
              {COUNTRIES.map((c) => (
                <option key={c} value={c}>{c}</option>
              ))}
            </select>
          </div>
          <Field label="Default currency" value={form.defaultCurrency ?? ""} onChange={(v) => patch("defaultCurrency", v)} placeholder="INR" />
        </div>
      </section>

      <section className="space-y-4">
        <h3 className="text-sm font-semibold text-[var(--text-primary)]">Sales defaults</h3>
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          <Field label="Default customer group" value={form.defaultCustomerGroup ?? ""} onChange={(v) => patch("defaultCustomerGroup", v)} />
          <Field label="Default territory" value={form.defaultTerritory ?? ""} onChange={(v) => patch("defaultTerritory", v)} />
          <Field label="Default price list" value={form.defaultPriceList ?? ""} onChange={(v) => patch("defaultPriceList", v)} />
          <Field label="Default bank account" value={form.defaultBankAccount ?? ""} onChange={(v) => patch("defaultBankAccount", v)} placeholder="Optional — after company exists" />
        </div>
      </section>

      <section className="space-y-3 border-t border-[var(--border)] pt-5">
        <h3 className="text-sm font-semibold text-[var(--text-primary)]">Chart of accounts</h3>
        <p className="text-sm text-[var(--text-secondary)]">
          Seed the default operational, cost, and tax ledger accounts (Consultant Expense, Bad Debt,
          Payment Clearing Account, Overseas Tax Payable, and more) under your company&apos;s standard
          account groups. Safe to run more than once — existing accounts are skipped.
        </p>
        <button
          type="button"
          onClick={seedAccounts}
          disabled={seeding || !form.companyName?.trim()}
          className="fo-btn fo-btn-secondary text-sm disabled:opacity-50"
        >
          {seeding ? "Seeding accounts…" : "Seed default accounts"}
        </button>
        {!form.companyName?.trim() ? (
          <p className="text-xs text-[var(--text-secondary)]">
            Save a company name above first.
          </p>
        ) : null}
        {seedErr ? <p className="text-sm text-[var(--danger)]">{seedErr}</p> : null}
        {seedMsg ? <p className="text-sm text-[var(--success)]">{seedMsg}</p> : null}
      </section>

      {error ? <p className="text-sm text-[var(--danger)]">{error}</p> : null}
      {saved ? (
        <p className="text-sm text-[var(--success)]">
          Saved. Master records were synced to ERPNext — form dropdowns should populate now.
        </p>
      ) : null}

      <LoadingButton
        type="button"
        onClick={save}
        loading={saving}
        loadingLabel="Saving…"
        className="fo-btn fo-btn-primary text-sm disabled:opacity-50"
      >
        Save & sync to ERPNext
      </LoadingButton>
      </div>
    </div>
  );
}

function Field({
  label,
  value,
  onChange,
  placeholder,
}: {
  label: string;
  value: string;
  onChange: (v: string) => void;
  placeholder?: string;
}) {
  return (
    <div>
      <label className="block text-sm font-medium mb-1">{label}</label>
      <input
        className="fo-input w-full"
        value={value}
        onChange={(e) => onChange(e.target.value)}
        placeholder={placeholder}
      />
    </div>
  );
}

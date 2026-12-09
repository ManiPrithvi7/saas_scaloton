"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import { PageHeader } from "@/components/ui/PageHeader";
import { SectionCard } from "@/components/ui/SectionCard";
import { LoadingButton } from "@/components/ui/LoadingButton";
import { LinkFieldSearch } from "@/components/erp/LinkFieldSearch";
import type { ReserveMembership, ReserveSettings as ReserveSettingsData } from "@/lib/reserves/client";
import {
  activationProblem,
  entitlementChangeProblem,
  type ReserveEntitlementFlags,
  type ReserveMembershipView,
} from "@/lib/reserves/contract";

type PoolRow = {
  name?: string;
  supplier: string;
  item_code: string;
  baseline_kg: string;
  processing_service: string;
  processing_rate: string;
  refill_supplier: string;
  active: boolean;
};

type Editable = {
  enabled: boolean;
  expiry_hours: number;
  scrap_warehouse: string;
  loss_account: string;
  recipients: string;
  pools: PoolRow[];
};

type CompanyErpUser = { name: string; email: string | null; fullName: string | null };

type RosterUser = { name: string; label: string; email: string | null };

const BLANK_POOL: PoolRow = {
  supplier: "",
  item_code: "",
  baseline_kg: "",
  processing_service: "",
  processing_rate: "",
  refill_supplier: "",
  active: true,
};

const BLANK_FLAGS: ReserveEntitlementFlags = {
  is_hod: false,
  is_operator: false,
  is_receiver: false,
  is_reserve_admin: false,
  active: true,
};

function toEditable(settings: ReserveSettingsData): Editable {
  return {
    enabled: settings.enabled,
    expiry_hours: settings.expiryHours ?? 4,
    scrap_warehouse: settings.scrapWarehouse ?? "",
    loss_account: settings.lossAccount ?? "",
    recipients: settings.recipients.join(", "),
    pools: settings.pools.map((p) => ({
      name: p.name,
      supplier: p.vendor ?? "",
      item_code: p.itemCode ?? "",
      baseline_kg: p.baselineKg ?? "",
      processing_service: "",
      processing_rate: "",
      refill_supplier: "",
      active: p.eligible,
    })),
  };
}

function toView(membership: ReserveMembership): ReserveMembershipView {
  return {
    erpUser: membership.erpUser,
    fullName: membership.fullName,
    isHod: membership.isHod,
    isOperator: membership.isOperator,
    isReceiver: membership.isReceiver,
    isReserveAdmin: membership.isReserveAdmin,
    active: membership.active,
  };
}

function flagsFromMembership(membership: ReserveMembershipView | null): ReserveEntitlementFlags {
  if (!membership) return { ...BLANK_FLAGS };
  return {
    is_hod: membership.isHod,
    is_operator: membership.isOperator,
    is_receiver: membership.isReceiver,
    is_reserve_admin: membership.isReserveAdmin,
    active: membership.active,
  };
}

function toConfiguration(form: Editable) {
  return {
    enabled: form.enabled,
    expiry_hours: Number(form.expiry_hours),
    ...(form.scrap_warehouse.trim() ? { scrap_warehouse: form.scrap_warehouse.trim() } : {}),
    ...(form.loss_account.trim() ? { loss_account: form.loss_account.trim() } : {}),
    recipients: form.recipients
      .split(",")
      .map((r) => r.trim())
      .filter(Boolean),
    pools: form.pools
      .filter((p) => p.supplier.trim() && p.item_code.trim())
      .map((p) => ({
        ...(p.name ? { name: p.name } : {}),
        supplier: p.supplier.trim(),
        item_code: p.item_code.trim(),
        baseline_kg: p.baseline_kg.trim(),
        ...(p.processing_service.trim() ? { processing_service: p.processing_service.trim() } : {}),
        ...(p.processing_rate.trim() ? { processing_rate: p.processing_rate.trim() } : {}),
        ...(p.refill_supplier.trim() ? { refill_supplier: p.refill_supplier.trim() } : {}),
        active: p.active,
      })),
  };
}

function newOperationKey(): string {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return crypto.randomUUID();
  }
  return `FO-${Date.now()}-${Math.random().toString(36).slice(2, 12)}`;
}

/**
 * Reserve governance configuration. Baselines never create stock: quantities are
 * reconciled with native entries by the deployment team, so this screen only writes
 * the routing masters the reserve extension reads.
 */
export function ReserveSettings() {
  const router = useRouter();
  const [revision, setRevision] = useState<number | null>(null);
  const [form, setForm] = useState<Editable | null>(null);
  const [memberships, setMemberships] = useState<ReserveMembershipView[]>([]);
  const [companyUsers, setCompanyUsers] = useState<CompanyErpUser[]>([]);
  const [status, setStatus] = useState<"loading" | "ready" | "unavailable">("loading");
  const [message, setMessage] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);
  const [saving, setSaving] = useState(false);

  const load = useCallback(async () => {
    setStatus("loading");
    const res = await fetch("/api/settings/reserves", { credentials: "same-origin" });
    const json = (await res.json()) as {
      settings?: ReserveSettingsData;
      revision?: number | null;
      companyUsers?: CompanyErpUser[];
      error?: { message?: string } | string;
    };
    if (!res.ok || !json.settings) {
      setForm(null);
      setStatus("unavailable");
      setMessage(typeof json.error === "string" ? json.error : json.error?.message ?? "Reserve settings are unreachable.");
      return;
    }
    setForm(toEditable(json.settings));
    setMemberships(json.settings.memberships.map(toView));
    setCompanyUsers(Array.isArray(json.companyUsers) ? json.companyUsers : []);
    setRevision(json.revision ?? null);
    setStatus("ready");
    setMessage(null);
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  // Union of company-scoped ERP users and existing membership rows. A member row can
  // outlive a User Permission momentarily; showing it lets an admin revoke it.
  const roster = useMemo<RosterUser[]>(() => {
    const byName = new Map<string, RosterUser>();
    for (const user of companyUsers) {
      byName.set(user.name, {
        name: user.name,
        label: user.fullName ?? user.email ?? user.name,
        email: user.email,
      });
    }
    for (const membership of memberships) {
      if (byName.has(membership.erpUser)) continue;
      byName.set(membership.erpUser, {
        name: membership.erpUser,
        label: membership.fullName ?? membership.erpUser,
        email: null,
      });
    }
    return Array.from(byName.values());
  }, [companyUsers, memberships]);

  const set = <K extends keyof Editable>(key: K, value: Editable[K]) => {
    setForm((f) => (f ? { ...f, [key]: value } : f));
    setSaved(false);
  };

  const setPool = (index: number, patch: Partial<PoolRow>) => {
    setForm((f) => {
      if (!f) return f;
      const pools = f.pools.map((p, i) => (i === index ? { ...p, ...patch } : p));
      return { ...f, pools };
    });
    setSaved(false);
  };

  const save = async () => {
    if (!form) return;
    if (form.enabled) {
      const problem = activationProblem(memberships);
      if (problem) {
        setMessage(problem);
        return;
      }
    }
    setSaving(true);
    setMessage(null);
    const res = await fetch("/api/settings/reserves", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      credentials: "same-origin",
      body: JSON.stringify({ expected_revision: revision, configuration: toConfiguration(form) }),
    });
    const json = (await res.json()) as { revision?: number | null; error?: { message?: string; code?: string } | string };
    setSaving(false);
    if (!res.ok) {
      setMessage(typeof json.error === "string" ? json.error : json.error?.message ?? "Save rejected.");
      if (json.error && typeof json.error === "object" && json.error.code === "STALE_REVISION") void load();
      return;
    }
    setRevision(json.revision ?? null);
    setSaved(true);
    router.refresh();
  };

  const onMembershipSaved = useCallback(
    (nextRevision: number | null, membership: ReserveMembershipView) => {
      setRevision(nextRevision);
      setMemberships((current) => {
        const exists = current.some((m) => m.erpUser === membership.erpUser);
        return exists
          ? current.map((m) => (m.erpUser === membership.erpUser ? membership : m))
          : [...current, membership];
      });
    },
    []
  );

  const header = (
    <PageHeader
      title="Reserve governance"
      description="Baselines, processing terms and designated decisions for the multi-vendor reserve pools. Stock quantities stay in ERPNext."
    />
  );

  if (status === "loading") {
    return (
      <div>
        {header}
        <p className="text-sm text-[var(--text-secondary)]">Loading reserve configuration…</p>
      </div>
    );
  }

  if (status === "unavailable" || !form) {
    return (
      <div>
        {header}
        <SectionCard>
          <p className="text-sm text-[var(--warning)]">{message}</p>
          <p className="mt-2 text-xs text-[var(--text-tertiary)]">
            Nothing was written. This screen stays closed until the reserve extension answers `get_settings`, because a
            blank form saved over a live configuration would erase baselines.
          </p>
          <button type="button" className="fo-btn fo-btn-secondary mt-3 text-sm" onClick={() => void load()}>
            Try again
          </button>
        </SectionCard>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      {header}

      <SectionCard title="Routing policy" description="Applies to this organization&apos;s company only.">
        <div className="space-y-4">
          <label className="flex items-start gap-3">
            <input
              type="checkbox"
              className="mt-0.5 h-4 w-4 rounded border-[var(--border-strong)]"
              checked={form.enabled}
              onChange={(e) => set("enabled", e.target.checked)}
            />
            <span>
              <span className="block text-sm font-medium text-[var(--text-primary)]">Govern reserve routing</span>
              <span className="block text-xs text-[var(--text-secondary)]">
                Orders whose stock rows total more than 10 kg keep buying through a Material Request; 10.00 kg and below
                route to the pools below. Activation needs at least one active HOD and one active operator or receiver.
              </span>
            </span>
          </label>
          <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
            <label className="text-sm">
              <span className="mb-1 block font-medium">Hold window (hours)</span>
              <input
                className="fo-input w-full"
                type="number"
                min={0.5}
                max={720}
                step={0.5}
                value={form.expiry_hours}
                onChange={(e) => set("expiry_hours", Number(e.target.value))}
              />
            </label>
            <div className="text-sm">
              <span className="mb-1 block font-medium">Scrap warehouse</span>
              <LinkFieldSearch
                linkDoctype="Warehouse"
                value={form.scrap_warehouse}
                onChange={(v) => set("scrap_warehouse", v)}
              />
            </div>
            <div className="text-sm">
              <span className="mb-1 block font-medium">Processing loss account</span>
              <LinkFieldSearch
                linkDoctype="Account"
                value={form.loss_account}
                onChange={(v) => set("loss_account", v)}
                filters={{ is_group: 0 }}
              />
            </div>
            <label className="text-sm">
              <span className="mb-1 block font-medium">Refill alert recipients</span>
              <input
                className="fo-input w-full"
                value={form.recipients}
                onChange={(e) => set("recipients", e.target.value)}
                placeholder="store@company.com, planning@company.com"
              />
            </label>
          </div>
        </div>
      </SectionCard>

      <SectionCard
        title="Reserve pools"
        description="One pool per vendor and SKU. Ranking uses (1 − free available / baseline) × 100, lowest first."
        isEmpty={form.pools.length === 0}
        empty="No pools yet. Add one row per vendor SKU you intend to reserve against."
        actions={
          <button
            type="button"
            className="fo-btn fo-btn-secondary text-sm"
            onClick={() => set("pools", [...form.pools, { ...BLANK_POOL }])}
          >
            Add pool
          </button>
        }
      >
        <div className="space-y-3">
          {form.pools.map((pool, index) => (
            <div key={`${pool.name ?? "new"}-${index}`} className="rounded-[var(--radius-sm)] border border-[var(--border)] p-3">
              <div className="grid grid-cols-1 gap-3 md:grid-cols-4">
                <Field label="Vendor (supplier)">
                  <LinkFieldSearch linkDoctype="Supplier" value={pool.supplier} onChange={(v) => setPool(index, { supplier: v })} />
                </Field>
                <Field label="SKU (item)">
                  <LinkFieldSearch linkDoctype="Item" value={pool.item_code} onChange={(v) => setPool(index, { item_code: v })} />
                </Field>
                <Field label="Baseline kg">
                  <input
                    className="fo-input w-full"
                    value={pool.baseline_kg}
                    onChange={(e) => setPool(index, { baseline_kg: e.target.value })}
                    inputMode="decimal"
                  />
                </Field>
                <Field label="Refill supplier">
                  <LinkFieldSearch
                    linkDoctype="Supplier"
                    value={pool.refill_supplier}
                    onChange={(v) => setPool(index, { refill_supplier: v })}
                  />
                </Field>
                <Field label="Processing service item">
                  <LinkFieldSearch
                    linkDoctype="Item"
                    value={pool.processing_service}
                    onChange={(v) => setPool(index, { processing_service: v })}
                  />
                </Field>
                <Field label="Processing rate">
                  <input
                    className="fo-input w-full"
                    value={pool.processing_rate}
                    onChange={(e) => setPool(index, { processing_rate: e.target.value })}
                    inputMode="decimal"
                  />
                </Field>
                <label className="flex items-end gap-2 text-sm pb-1">
                  <input
                    type="checkbox"
                    checked={pool.active}
                    onChange={(e) => setPool(index, { active: e.target.checked })}
                  />
                  <span className="text-[var(--text-secondary)]">{pool.name ? pool.name : "New pool"} active</span>
                </label>
                <div className="flex items-end justify-end">
                  <button
                    type="button"
                    className="text-xs text-[var(--danger)] hover:underline"
                    onClick={() => set("pools", form.pools.filter((_, i) => i !== index))}
                  >
                    Remove row
                  </button>
                </div>
              </div>
            </div>
          ))}
        </div>
      </SectionCard>

      <SectionCard
        title="Designated roles"
        description="Manager and admin status do not approve stock. HOD, operator, receiver and reserve-admin entitlements are granted per company member here. Each change is revision-checked and audited in ERPNext."
        isEmpty={roster.length === 0}
        empty="No company users found. Provision a Company User Permission for this company first."
      >
        <ul className="space-y-3">
          {roster.map((member) => {
            const current = memberships.find((m) => m.erpUser === member.name) ?? null;
            return (
              <EntitlementRow
                key={member.name}
                member={member}
                current={current}
                enabled={form.enabled}
                revision={revision}
                memberships={memberships}
                onSaved={onMembershipSaved}
                onReload={() => void load()}
              />
            );
          })}
        </ul>
      </SectionCard>

      {message ? <p className="text-sm text-[var(--danger)]">{message}</p> : null}
      {saved ? <p className="text-sm text-[var(--success)]">Reserve configuration saved.</p> : null}

      <LoadingButton
        className="fo-btn fo-btn-primary text-sm disabled:opacity-50"
        loading={saving}
        loadingLabel="Saving…"
        onClick={() => void save()}
      >
        Save reserve configuration
      </LoadingButton>
    </div>
  );
}

function Field({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <label className="text-sm">
      <span className="mb-1 block text-xs text-[var(--text-secondary)]">{label}</span>
      {children}
    </label>
  );
}

function EntitlementRow({
  member,
  current,
  enabled,
  revision,
  memberships,
  onSaved,
  onReload,
}: {
  member: RosterUser;
  current: ReserveMembershipView | null;
  enabled: boolean;
  revision: number | null;
  memberships: ReserveMembershipView[];
  onSaved: (revision: number | null, membership: ReserveMembershipView) => void;
  onReload: () => void;
}) {
  const [flags, setFlags] = useState<ReserveEntitlementFlags>(() => flagsFromMembership(current));
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<string | null>(null);

  // A save or reload elsewhere can change this row's committed flags.
  useEffect(() => {
    setFlags(flagsFromMembership(current));
  }, [current]);

  const toggle = (key: keyof ReserveEntitlementFlags) => {
    setFlags((prev) => ({ ...prev, [key]: !prev[key] }));
    setResult(null);
  };

  const save = async () => {
    const problem = entitlementChangeProblem({
      memberships,
      erpUser: member.name,
      nextFlags: flags,
      enabled,
    });
    if (problem) {
      setResult(problem);
      return;
    }

    setBusy(true);
    setResult(null);
    const res = await fetch("/api/settings/reserves", {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      credentials: "same-origin",
      body: JSON.stringify({
        erp_user: member.name,
        flags,
        expected_revision: revision,
        operation_key: newOperationKey(),
      }),
    });
    const json = (await res.json().catch(() => ({}))) as {
      revision?: number | null;
      data?: { membership?: ReserveMembership };
      error?: { message?: string; code?: string } | string;
    };
    setBusy(false);

    if (!res.ok) {
      const code = json.error && typeof json.error === "object" ? json.error.code : undefined;
      setResult(
        typeof json.error === "string"
          ? json.error
          : (json.error?.message ?? "Could not save this entitlement")
      );
      if (code === "STALE_REVISION") onReload();
      return;
    }

    const saved = json.data?.membership;
    const view: ReserveMembershipView = saved
      ? toView(saved)
      : {
          erpUser: member.name,
          fullName: member.label,
          isHod: flags.is_hod,
          isOperator: flags.is_operator,
          isReceiver: flags.is_receiver,
          isReserveAdmin: flags.is_reserve_admin,
          active: flags.active,
        };
    onSaved(json.revision ?? revision, view);
    setResult("Saved.");
  };

  return (
    <li className="rounded-[var(--radius-sm)] border border-[var(--border)] p-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="min-w-56 flex-1 truncate text-sm text-[var(--text-primary)]" title={member.email ?? member.name}>
          {member.label} <span className="text-xs text-[var(--text-tertiary)]">{member.email ?? member.name}</span>
        </span>
        <span className="text-xs text-[var(--text-tertiary)]">
          {current ? (current.active ? "active" : "inactive") : "not granted"}
        </span>
      </div>

      <div className="mt-3 flex flex-wrap gap-x-5 gap-y-2">
        <FlagCheckbox label="HOD" checked={flags.is_hod} disabled={busy} onChange={() => toggle("is_hod")} />
        <FlagCheckbox label="Operator" checked={flags.is_operator} disabled={busy} onChange={() => toggle("is_operator")} />
        <FlagCheckbox label="Receiver" checked={flags.is_receiver} disabled={busy} onChange={() => toggle("is_receiver")} />
        <FlagCheckbox
          label="Reserve admin"
          checked={flags.is_reserve_admin}
          disabled={busy}
          onChange={() => toggle("is_reserve_admin")}
        />
        <FlagCheckbox label="Active" checked={flags.active} disabled={busy} onChange={() => toggle("active")} />
      </div>

      <div className="mt-3 flex flex-wrap items-center gap-3">
        <LoadingButton
          className="fo-btn fo-btn-secondary text-sm"
          loading={busy}
          loadingLabel="Saving…"
          onClick={() => void save()}
        >
          Save entitlements
        </LoadingButton>
        {result ? (
          <span
            className={`text-xs ${
              result === "Saved." ? "text-[var(--success)]" : "text-[var(--danger)]"
            }`}
          >
            {result}
          </span>
        ) : null}
      </div>
    </li>
  );
}

function FlagCheckbox({
  label,
  checked,
  disabled,
  onChange,
}: {
  label: string;
  checked: boolean;
  disabled: boolean;
  onChange: () => void;
}) {
  return (
    <label className="flex items-center gap-2 text-sm">
      <input type="checkbox" checked={checked} disabled={disabled} onChange={onChange} />
      <span className="text-[var(--text-secondary)]">{label}</span>
    </label>
  );
}

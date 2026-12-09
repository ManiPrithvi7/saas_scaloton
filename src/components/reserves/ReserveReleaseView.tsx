"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { PageHeader } from "@/components/ui/PageHeader";
import { SectionCard } from "@/components/ui/SectionCard";
import { LoadingButton } from "@/components/ui/LoadingButton";
import type { ReservePool, ReserveRelease } from "@/lib/reserves/client";
import type { ReserveError } from "@/lib/reserves/client";
import { isCountdownState, isWaitingState } from "@/lib/reserves/board";
import { operationKeyFor, type ReserveAction } from "@/lib/reserves/contract";

type LoadState = "loading" | "ready" | "error";

const HOLD_STATES = new Set(["Pending HOD Approval", "Approved / Committed"]);

function kg(value: string | null): string {
  return value ? `${value} kg` : "—";
}

function pct(value: string | null): string {
  return value === null ? "—" : `${Number(value).toFixed(0)}%`;
}

function randomPart(): string {
  return `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`;
}

function remaining(expiresAt: string, now: number): string {
  const until = Date.parse(expiresAt);
  if (Number.isNaN(until)) return "deadline unreadable";
  const ms = until - now;
  if (ms <= 0) return "deadline passed";
  const minutes = Math.floor(ms / 60_000);
  const hours = Math.floor(minutes / 60);
  return hours > 0 ? `${hours}h ${minutes % 60}m left` : `${minutes}m left`;
}

/**
 * Reserve Release detail. Buttons exist only where the extension returned the action;
 * the server re-checks authority, revision, stock and deadline either way, so this is
 * a convenience layer and never the gate.
 */
export function ReserveReleaseView({ name }: { name: string }) {
  const [release, setRelease] = useState<ReserveRelease | null>(null);
  const [pools, setPools] = useState<ReservePool[]>([]);
  const [status, setStatus] = useState<LoadState>("loading");
  const [message, setMessage] = useState<string | null>(null);
  const [conflict, setConflict] = useState<ReserveError | null>(null);
  const [busy, setBusy] = useState<ReserveAction | null>(null);
  const [now, setNow] = useState(() => Date.now());
  const operationKeys = useRef(new Map<string, string>());

  const load = useCallback(async () => {
    setStatus("loading");
    try {
      const res = await fetch(`/api/erpnext/reserves?release=${encodeURIComponent(name)}`, { credentials: "same-origin" });
      const json = (await res.json()) as { data?: ReserveRelease; error?: ReserveError | string };
      if (!res.ok) {
        setMessage(typeof json.error === "string" ? json.error : json.error?.message ?? "Could not load the release");
        setStatus("error");
        return;
      }
      setRelease(json.data ?? null);
      setMessage(null);
      setStatus("ready");
      if (json.data?.itemCode) {
        const poolsRes = await fetch(`/api/erpnext/reserves?item=${encodeURIComponent(json.data.itemCode)}`, { credentials: "same-origin" });
        const poolsJson = (await poolsRes.json()) as { data?: ReservePool[] };
        setPools(Array.isArray(poolsJson.data) ? poolsJson.data : []);
      }
    } catch (err) {
      setMessage(err instanceof Error ? err.message : "Network error");
      setStatus("error");
    }
  }, [name]);

  useEffect(() => {
    void load();
  }, [load]);

  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 30_000);
    return () => clearInterval(timer);
  }, []);

  const run = async (action: ReserveAction, payload: Record<string, unknown>) => {
    if (!release) return;
    const revision = release.revision;
    const mapKey = `${action}:${revision ?? "new"}`;
    let operationKey = operationKeys.current.get(mapKey);
    if (!operationKey) {
      operationKey = operationKeyFor(release.name, action, revision, randomPart());
      operationKeys.current.set(mapKey, operationKey);
    }

    setBusy(action);
    setConflict(null);
    try {
      const res = await fetch("/api/erpnext/reserves", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        credentials: "same-origin",
        body: JSON.stringify({
          release_name: release.name,
          action,
          operation_key: operationKey,
          expected_revision: revision,
          payload,
        }),
      });
      const json = (await res.json()) as { error?: ReserveError };
      // A conflict means this receipt is spent or the page is stale: drop it so the
      // next attempt is a new command rather than a replay of a rejected one.
      if (!res.ok) {
        if (json.error?.code === "IDEMPOTENCY_CONFLICT" || json.error?.code === "STALE_REVISION") {
          operationKeys.current.delete(mapKey);
        }
        setConflict(json.error ?? { code: "UNAVAILABLE", status: res.status, message: "Command rejected.", retryable: false });
        setBusy(null);
        return;
      }
      operationKeys.current.delete(mapKey);
      setBusy(null);
      await load();
    } catch (err) {
      setBusy(null);
      setConflict({
        code: "UNAVAILABLE",
        status: 503,
        message: err instanceof Error ? `No confirmation received: ${err.message}` : "No confirmation received.",
        retryable: true,
      });
    }
  };

  const header = (
    <PageHeader
      title={release ? `${release.itemCode ?? release.name} · ${kg(release.requiredKg)}` : "Reserve release"}
      description={release?.salesOrder ? `Sales Order ${release.salesOrder}${release.customer ? ` · ${release.customer}` : ""}` : name}
      breadcrumb={[
        { label: "Board", href: "/dashboard/board" },
        { label: "Reserve releases" },
        { label: name },
      ]}
      actions={
        <button type="button" className="fo-btn fo-btn-secondary text-sm" onClick={() => void load()} disabled={status === "loading"}>
          {status === "loading" ? "Reloading…" : "Reload"}
        </button>
      }
    />
  );

  if (status === "loading" && !release) {
    return (
      <div>
        {header}
        <p className="text-sm text-[var(--text-secondary)]">Loading the release…</p>
      </div>
    );
  }

  if (status === "error" || !release) {
    return (
      <div>
        {header}
        <SectionCard>
          <p className="text-sm text-[var(--danger)]">
            {message ?? "The reserve service did not return this release."}
          </p>
          <p className="mt-2 text-xs text-[var(--text-tertiary)]">
            Nothing was changed. If the reserve extension is not installed on this ERPNext site yet, every release read
            fails closed by design.
          </p>
        </SectionCard>
      </div>
    );
  }

  const liveByName = new Map(pools.map((p) => [p.name, p]));
  const waiting = isWaitingState(release.state);
  const counting = isCountdownState(release.state) && Boolean(release.expiresAt);
  const canAct = HOLD_STATES.has(release.state ?? "") || waiting;

  return (
    <div className="space-y-6">
      {header}

      {conflict ? (
        <div className="fo-card border-[var(--danger)] p-3" role="alert">
          <p className="text-sm font-medium text-[var(--danger)]">
            {conflict.code === "STALE_REVISION"
              ? "This page is out of date. Reload before deciding."
              : conflict.code === "DEADLINE_PASSED"
                ? "The four-hour window closed, so the stock has been or will be released."
                : conflict.code === "RETRYABLE_CONFLICT"
                  ? "The reserve service was locked by another writer. Reload and retry."
                  : conflict.message}
            {conflict.retryable ? " Retry is safe once the state below is reloaded." : ""}
          </p>
          <p className="mt-1 text-xs text-[var(--text-tertiary)]">
            {conflict.code} · no stock movement was confirmed
          </p>
        </div>
      ) : null}

      <SectionCard
        title="Allocation"
        description={`Revision ${release.revision ?? "—"} · state ${release.state ?? "unknown"}`}
      >
        <dl className="grid grid-cols-2 gap-3 text-sm md:grid-cols-4">
          <Fact label="SKU" value={release.itemName ? `${release.itemName} (${release.itemCode ?? "—"})` : release.itemCode ?? "—"} />
          <Fact label="Required" value={kg(release.requiredKg)} />
          <Fact label="Pool" value={release.pool ?? "none"} />
          <Fact
            label="Deadline"
            value={
              waiting
                ? "not started"
                : counting
                  ? `${release.expiresAt} · ${remaining(release.expiresAt!, now)}`
                  : (release.expiresAt ?? "—")
            }
          />
        </dl>
        {waiting ? (
          <p className="mt-3 text-sm text-[var(--warning)]">
            No stock is held for this SKU yet and no timer is running. Retrying re-evaluates every waiting sibling on
            this order as one cohort.
          </p>
        ) : null}
        {release.blockers.length ? (
          <ul className="mt-3 space-y-1 text-sm text-[var(--text-secondary)]">
            {release.blockers.map((b, i) => (
              <li key={`${b.code}-${i}`}>
                {b.code}
                {b.detail ? ` — ${b.detail}` : ""}
              </li>
            ))}
          </ul>
        ) : null}
        {release.sourceRows.length ? (
          <p className="mt-3 text-xs text-[var(--text-tertiary)]">
            Source rows:{" "}
            {release.sourceRows
              .map((r) => `${r.salesOrderItem ?? "?"} (${kg(r.qtyKg)})`)
              .join(", ")}
          </p>
        ) : null}
      </SectionCard>

      <SectionCard
        title="Vendor comparison"
        description="Snapshot taken when the hold was decided, next to the stock the pools hold right now."
        isEmpty={release.comparisons.length === 0}
        empty="The extension returned no ranked vendors for this release."
      >
        <table className="w-full text-left text-sm">
          <thead>
            <tr className="text-xs uppercase tracking-wide text-[var(--text-tertiary)]">
              <th className="py-2 pr-3">#</th>
              <th className="py-2 pr-3">Vendor pool</th>
              <th className="py-2 pr-3">Snapshot</th>
              <th className="py-2 pr-3">Now</th>
              <th className="py-2 pr-3">Eligible</th>
            </tr>
          </thead>
          <tbody>
            {release.comparisons.map((c, i) => {
              const live = liveByName.get(c.pool);
              return (
                <tr key={`${c.pool}-${i}`} className="border-t border-[var(--border)]">
                  <td className="py-2 pr-3 text-[var(--text-tertiary)]">{c.rank ?? i + 1}</td>
                  <td className="py-2 pr-3">
                    <span className="font-medium text-[var(--text-primary)]">{c.pool || "—"}</span>
                    {c.isRecommendation ? (
                      <span className="ml-2 rounded-full bg-[var(--accent-light)] px-2 py-0.5 text-[11px] text-[var(--accent)]">
                        recommended
                      </span>
                    ) : null}
                  </td>
                  <td className="py-2 pr-3">
                    {pct(c.utilizationPct)} · {kg(c.freeAvailableKg)} of {kg(c.baselineKg)}
                  </td>
                  <td className="py-2 pr-3">
                    {live ? `${pct(live.utilizationPct)} · ${kg(live.freeAvailableKg)}` : "—"}
                  </td>
                  <td className="py-2 pr-3">
                    {c.eligible ? "yes" : `no — ${c.reason ?? "excluded"}`}
                    {!liveByName.has(c.pool) && pools.length ? <span className="text-[var(--text-tertiary)]"> (pool inactive)</span> : null}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </SectionCard>

      <SectionCard title="Decisions" description="Only the actions the reserve service authorized for you.">
        {!canAct && release.actions.length === 0 ? (
          <p className="text-sm text-[var(--text-tertiary)]">
            This release needs no decision from you{release.state ? ` while it is ${release.state}` : ""}.
          </p>
        ) : null}
        <div className="flex flex-wrap gap-2">
          {release.actions.includes("approve") ? (
            <LoadingButton
              className="fo-btn fo-btn-primary text-sm"
              loading={busy === "approve"}
              loadingLabel="Approving…"
              onClick={() => void run("approve", {})}
            >
              Approve and commit
            </LoadingButton>
          ) : null}
          {release.actions.includes("retry_cohort") ? (
            <LoadingButton
              className="fo-btn fo-btn-secondary text-sm"
              loading={busy === "retry_cohort"}
              loadingLabel="Retrying…"
              onClick={() => void run("retry_cohort", {})}
            >
              Retry whole cohort
            </LoadingButton>
          ) : null}
        </div>

        {release.actions.includes("reassign_and_approve") ? (
          <ReasonForm
            title="Reassign and approve"
            pools={pools.filter((p) => p.eligible).map((p) => p.name)}
            submitLabel="Reassign"
            busy={busy === "reassign_and_approve"}
            requirePool
            onSubmit={(values) => run("reassign_and_approve", { target_pool: values.pool, reason: values.reason })}
          />
        ) : null}

        {release.actions.includes("override_external") ? (
          <ReasonForm
            title="Route this SKU to external purchase"
            pools={[]}
            submitLabel="Override"
            busy={busy === "override_external"}
            onSubmit={(values) => run("override_external", { reason: values.reason })}
          />
        ) : null}

        {release.actions.includes("dispatch") ? (
          <DispatchForm
            busy={busy === "dispatch"}
            maxKg={release.requiredKg}
            onSubmit={(qtyKg) => run("dispatch", { qty_kg: qtyKg })}
          />
        ) : null}

        {release.actions.includes("receive") ? (
          <ReceiveForm
            busy={busy === "receive"}
            dispatchRefs={release.nativeRefs.filter((r) => r.doctype === "Stock Entry").map((r) => r.name)}
            onSubmit={(payload) => run("receive", payload)}
          />
        ) : null}
      </SectionCard>

      {release.nativeRefs.length ? (
        <SectionCard title="Native records" description="Every movement is a submitted ERPNext document.">
          <ul className="space-y-1 text-sm">
            {release.nativeRefs.map((r) => (
              <li key={`${r.doctype}/${r.name}`} className="flex items-center gap-2">
                <span className="text-[var(--text-tertiary)]">{r.doctype}</span>
                <span className="font-medium text-[var(--text-primary)]">{r.name}</span>
              </li>
            ))}
          </ul>
        </SectionCard>
      ) : null}

      <p className="text-xs text-[var(--text-tertiary)]">
        {release.name} shows only the state the reserve service reports; deciding here never moves stock on its own.
      </p>
    </div>
  );
}

function Fact({ label, value }: { label: string; value: string }) {
  return (
    <div>
      <dt className="text-xs uppercase tracking-wide text-[var(--text-tertiary)]">{label}</dt>
      <dd className="mt-0.5 text-[var(--text-primary)]">{value}</dd>
    </div>
  );
}

function ReasonForm({
  title,
  pools,
  submitLabel,
  busy,
  requirePool,
  onSubmit,
}: {
  title: string;
  pools: string[];
  submitLabel: string;
  busy: boolean;
  requirePool?: boolean;
  onSubmit: (values: { pool: string; reason: string }) => void | Promise<void>;
}) {
  const [pool, setPool] = useState(pools[0] ?? "");
  const [reason, setReason] = useState("");
  const invalid = requirePool ? !pool || !reason.trim() : !reason.trim();

  return (
    <form
      className="mt-5 border-t border-[var(--border)] pt-4"
      onSubmit={(e) => {
        e.preventDefault();
        if (invalid) return;
        void onSubmit({ pool, reason });
        setReason("");
      }}
    >
      <p className="text-sm font-medium text-[var(--text-primary)]">{title}</p>
      <p className="mt-0.5 text-xs text-[var(--text-secondary)]">
        A reason is required and recorded against the release.
      </p>
      <div className="mt-2 flex flex-wrap items-end gap-3">
        {requirePool ? (
          <label className="text-sm">
            <span className="mb-1 block text-xs text-[var(--text-secondary)]">Target pool</span>
            <select className="fo-input" value={pool} onChange={(e) => setPool(e.target.value)}>
              {pools.length === 0 ? <option value="">No eligible pool</option> : null}
              {pools.map((p) => (
                <option key={p} value={p}>
                  {p}
                </option>
              ))}
            </select>
          </label>
        ) : null}
        <label className="min-w-64 flex-1 text-sm">
          <span className="mb-1 block text-xs text-[var(--text-secondary)]">Reason</span>
          <input className="fo-input w-full" value={reason} onChange={(e) => setReason(e.target.value)} maxLength={900} />
        </label>
        <LoadingButton className="fo-btn fo-btn-secondary text-sm" loading={busy} loadingLabel="Working…" disabled={invalid}>
          {submitLabel}
        </LoadingButton>
      </div>
    </form>
  );
}

function DispatchForm({
  busy,
  maxKg,
  onSubmit,
}: {
  busy: boolean;
  maxKg: string | null;
  onSubmit: (qtyKg: string) => void | Promise<void>;
}) {
  const [qty, setQty] = useState(maxKg ?? "");
  const valid = /^\d+(\.\d{1,3})?$/.test(qty.trim()) && Number(qty) > 0;
  return (
    <form
      className="mt-5 border-t border-[var(--border)] pt-4"
      onSubmit={(e) => {
        e.preventDefault();
        if (!valid) return;
        void onSubmit(qty.trim());
      }}
    >
      <p className="text-sm font-medium text-[var(--text-primary)]">Record vendor dispatch</p>
      <p className="mt-0.5 text-xs text-[var(--text-secondary)]">
        Committed stock moves to that vendor&apos;s transit warehouse — a physical hand-over, not a logical swap.
      </p>
      <div className="mt-2 flex flex-wrap items-end gap-3">
        <label className="text-sm">
          <span className="mb-1 block text-xs text-[var(--text-secondary)]">Dispatched kg{maxKg ? ` of ${maxKg}` : ""}</span>
          <input className="fo-input w-40" value={qty} onChange={(e) => setQty(e.target.value)} inputMode="decimal" />
        </label>
        <LoadingButton className="fo-btn fo-btn-secondary text-sm" loading={busy} loadingLabel="Posting…" disabled={!valid}>
          Dispatch
        </LoadingButton>
      </div>
    </form>
  );
}

function ReceiveForm({
  busy,
  dispatchRefs,
  onSubmit,
}: {
  busy: boolean;
  dispatchRefs: string[];
  onSubmit: (payload: Record<string, unknown>) => void | Promise<void>;
}) {
  const [dispatchRef, setDispatchRef] = useState(dispatchRefs[0] ?? "");
  const [received, setReceived] = useState("");
  const [finalize, setFinalize] = useState(false);
  const [scrap, setScrap] = useState("0");
  const [loss, setLoss] = useState("0");
  const [reason, setReason] = useState("");
  const numberOk = (v: string) => /^\d+(\.\d{1,3})?$/.test(v.trim());
  const valid =
    Boolean(dispatchRef.trim()) && numberOk(received) && (!finalize || (numberOk(scrap) && numberOk(loss) && reason.trim().length > 0));

  return (
    <form
      className="mt-5 border-t border-[var(--border)] pt-4"
      onSubmit={(e) => {
        e.preventDefault();
        if (!valid) return;
        void onSubmit(
          finalize
            ? {
                dispatch_ref: dispatchRef.trim(),
                received_kg: received.trim(),
                finalize: true,
                scrap_kg: scrap.trim(),
                loss_kg: loss.trim(),
                discrepancy_reason: reason.trim(),
              }
            : { dispatch_ref: dispatchRef.trim(), received_kg: received.trim(), finalize: false }
        );
      }}
    >
      <p className="text-sm font-medium text-[var(--text-primary)]">Record factory receipt</p>
      <p className="mt-0.5 text-xs text-[var(--text-secondary)]">
        Actual weighed kg only. A short receipt stays outstanding until you finalize the dispatch, which is when scrap
        and loss get booked.
      </p>
      <div className="mt-2 flex flex-wrap items-end gap-3">
        <label className="text-sm">
          <span className="mb-1 block text-xs text-[var(--text-secondary)]">Dispatch</span>
          <input
            className="fo-input w-56"
            list="reserve-dispatch-refs"
            value={dispatchRef}
            onChange={(e) => setDispatchRef(e.target.value)}
          />
          <datalist id="reserve-dispatch-refs">
            {dispatchRefs.map((r) => (
              <option key={r} value={r} />
            ))}
          </datalist>
        </label>
        <label className="text-sm">
          <span className="mb-1 block text-xs text-[var(--text-secondary)]">Received kg</span>
          <input className="fo-input w-32" value={received} onChange={(e) => setReceived(e.target.value)} inputMode="decimal" />
        </label>
        <label className="text-sm">
          <span className="mb-1 block text-xs text-[var(--text-secondary)]">Scrap kg</span>
          <input className="fo-input w-28" value={scrap} onChange={(e) => setScrap(e.target.value)} inputMode="decimal" disabled={!finalize} />
        </label>
        <label className="text-sm">
          <span className="mb-1 block text-xs text-[var(--text-secondary)]">Loss kg</span>
          <input className="fo-input w-28" value={loss} onChange={(e) => setLoss(e.target.value)} inputMode="decimal" disabled={!finalize} />
        </label>
        <label className="min-w-56 flex-1 text-sm">
          <span className="mb-1 block text-xs text-[var(--text-secondary)]">Discrepancy reason</span>
          <input className="fo-input w-full" value={reason} onChange={(e) => setReason(e.target.value)} disabled={!finalize} maxLength={900} />
        </label>
        <label className="flex items-center gap-2 text-sm">
          <input type="checkbox" checked={finalize} onChange={(e) => setFinalize(e.target.checked)} />
          Finalize dispatch
        </label>
        <LoadingButton className="fo-btn fo-btn-secondary text-sm" loading={busy} loadingLabel="Posting…" disabled={!valid}>
          {finalize ? "Receive and finalize" : "Receive"}
        </LoadingButton>
      </div>
    </form>
  );
}

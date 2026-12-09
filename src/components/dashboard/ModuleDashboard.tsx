"use client";

import { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { erpFetch } from "@/lib/erpnext/erp-fetch";

type KpiCard = {
  label: string;
  value: string;
  hint?: string;
  tone?: "success" | "warning" | "danger" | "neutral";
};

type MasterCard = {
  title: string;
  description: string;
  href?: string;
};

type ModuleDashboardProps = {
  title: string;
  subtitle: string;
  chartTitle: string;

  apiEndpoint: string; // e.g. /api/erpnext/purchase-order
  dateField: string; // e.g. schedule_date
  amountField?: string; // e.g. grand_total

  kpi: {
    countLabel: string;
    totalLabel: string;
    averageLabel: string;
  };

  masters: MasterCard[];
};

type Grouped = { count: number; sum: number };

function formatINR(value: number) {
  if (!Number.isFinite(value)) return "₹0";
  return new Intl.NumberFormat("en-IN", { maximumFractionDigits: 2 }).format(value);
}

function parseYMD(dateLike: unknown): { y: number; m: number; d: number } | null {
  if (dateLike == null) return null;
  const s = String(dateLike).slice(0, 10);
  const parts = s.split("-");
  if (parts.length !== 3) return null;
  const [y, m, d] = parts.map((p) => Number(p));
  if (!Number.isFinite(y) || !Number.isFinite(m) || !Number.isFinite(d)) return null;
  return { y, m, d };
}

function monthKey(y: number, m: number) {
  return `${y}-${String(m).padStart(2, "0")}`;
}

function monthLabel(m: number) {
  return ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"][m - 1] ?? "";
}

/** Always show the last N calendar months (zero-filled when no records exist). */
function buildLastMonthSeries(grouped: Map<string, Grouped>, months = 6) {
  const now = new Date();
  const points: { label: string; value: number; key: string }[] = [];
  for (let i = months - 1; i >= 0; i -= 1) {
    const d = new Date(now.getFullYear(), now.getMonth() - i, 1);
    const key = monthKey(d.getFullYear(), d.getMonth() + 1);
    const g = grouped.get(key);
    points.push({ key, label: monthLabel(d.getMonth() + 1), value: g?.count ?? 0 });
  }
  return points;
}

function buildLinePoints(points: { label: string; value: number }[], maxPoints: number) {
  const sliced = points.slice(-maxPoints);
  const max = Math.max(1, ...sliced.map((p) => p.value));
  return { sliced, max };
}

function MiniLineChart({ points }: { points: { label: string; value: number }[] }) {
  const WIDTH = 520;
  const HEIGHT = 180;
  const PLOT_TOP = 18;
  const PLOT_BOTTOM = 44;
  const PLOT_HEIGHT = HEIGHT - PLOT_TOP - PLOT_BOTTOM;

  const { sliced, max } = useMemo(() => buildLinePoints(points, 7), [points]);

  const polyline = (() => {
    if (sliced.length === 0) return "";
    if (sliced.length === 1) {
      const y = PLOT_TOP + (1 - sliced[0].value / max) * PLOT_HEIGHT;
      return `0,${y} ${WIDTH},${y}`;
    }
    return sliced
      .map((p, idx) => {
        const x = (idx * WIDTH) / (sliced.length - 1);
        const y = PLOT_TOP + (1 - p.value / max) * PLOT_HEIGHT;
        return `${x},${y}`;
      })
      .join(" ");
  })();

  const yTicks = [0, 0.25, 0.5, 0.75, 1].map((t) => {
    const y = PLOT_TOP + (1 - t) * PLOT_HEIGHT;
    return { y };
  });

  const labelEvery = sliced.length > 4 ? 2 : 1;

  return (
    <div className="w-full">
      <div className="h-44 sm:h-52">
        <svg viewBox={`0 0 ${WIDTH} ${HEIGHT}`} className="w-full h-full" role="img" aria-label="trend chart">
          {yTicks.map((t, idx) => (
            <g key={idx}>
              <line x1={0} x2={WIDTH} y1={t.y} y2={t.y} stroke="rgba(0,0,0,0.06)" />
            </g>
          ))}
          {polyline && (
            <>
              <polyline fill="none" stroke="var(--accent)" strokeWidth="2.5" strokeLinejoin="round" points={polyline} />
              {sliced.map((p, idx) => {
                const x = sliced.length === 1 ? WIDTH / 2 : (idx * WIDTH) / (sliced.length - 1);
                const y = PLOT_TOP + (1 - p.value / max) * PLOT_HEIGHT;
                return <circle key={p.label + idx} cx={x} cy={y} r={3.5} fill="var(--accent)" />;
              })}
            </>
          )}
          {sliced.map((p, idx) => {
            if (idx % labelEvery !== 0) return null;
            const x = sliced.length === 1 ? WIDTH / 2 : (idx * WIDTH) / (sliced.length - 1);
            const y = HEIGHT - 16;
            return (
              <text key={p.label + idx} x={x} y={y} textAnchor="middle" fontSize="11" fill="rgba(0,0,0,0.45)">
                {p.label}
              </text>
            );
          })}
        </svg>
      </div>
    </div>
  );
}

export default function ModuleDashboard(props: ModuleDashboardProps) {
  const {
    title,
    subtitle,
    chartTitle,
    apiEndpoint,
    dateField,
    amountField,
    kpi,
    masters,
  } = props;

  const [trendPoints, setTrendPoints] = useState<{ label: string; value: number }[]>([]);
  const [kpis, setKpis] = useState<{ count: number; total: number; average: number } | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;

    async function run() {
      setLoading(true);
      setError(null);
      try {
        const fields = Array.from(new Set([dateField, amountField, "name", "docstatus"].filter(Boolean)));

        const params = new URLSearchParams({
          limit_page_length: "100",
          limit_start: "0",
          order_by: `${dateField} desc`,
          fields: JSON.stringify(fields),
        });

        const res = await erpFetch(`${apiEndpoint}?${params.toString()}`);
        const json = await res.json();
        if (!res.ok) throw new Error(json?.error ?? res.statusText);

        const list = Array.isArray(json?.data) ? json.data : [];
        const grouped = new Map<string, Grouped>();

        let overallCount = 0;
        let overallSum = 0;

        for (const row of list) {
          const d = parseYMD((row as Record<string, unknown>)[dateField]);
          if (!d) continue;
          const key = monthKey(d.y, d.m);
          const entry = grouped.get(key) ?? { count: 0, sum: 0 };
          entry.count += 1;

          const rawAmount = amountField ? (row as Record<string, unknown>)[amountField] : undefined;
          const amount = rawAmount == null ? 0 : Number(rawAmount);
          if (Number.isFinite(amount)) entry.sum += amount;

          grouped.set(key, entry);
          overallCount += 1;
          overallSum += Number.isFinite(amount) ? amount : 0;
        }

        const points = buildLastMonthSeries(grouped, 6).map(({ label, value }) => ({ label, value }));

        const monthBuckets = 6;
        const total = amountField ? overallSum : overallCount;
        const average = amountField ? (overallCount > 0 ? overallSum / overallCount : 0) : overallCount / monthBuckets;

        if (!cancelled) {
          setTrendPoints(points);
          setKpis({ count: overallCount, total, average });
          setLoading(false);
        }
      } catch (e) {
        if (cancelled) return;
        setError(e instanceof Error ? e.message : String(e));
        setLoading(false);
      }
    }

    run();
    return () => {
      cancelled = true;
    };
  }, [apiEndpoint, amountField, dateField]);

  const hasTrendData = trendPoints.some((p) => p.value > 0);

  const cards: KpiCard[] = [
    {
      label: kpi.countLabel,
      value: kpis ? String(kpis.count) : "—",
      tone: "neutral",
    },
    {
      label: kpi.totalLabel,
      value: kpis
        ? amountField
          ? `₹ ${formatINR(kpis.total)}`
          : String(kpis.total)
        : amountField
          ? "₹ —"
          : "—",
      tone: "success",
    },
    {
      label: kpi.averageLabel,
      value: kpis
        ? amountField
          ? `₹ ${formatINR(kpis.average)}`
          : kpis.average.toFixed(2)
        : amountField
          ? "₹ —"
          : "—",
      tone: "warning",
    },
  ];

  return (
    <div>
      <div className="mb-6 flex flex-col gap-2 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <h1 className="text-2xl font-semibold text-[var(--text-primary)]">{title}</h1>
          <p className="mt-1 text-[var(--text-secondary)]">{subtitle}</p>
        </div>
      </div>

      {error && (
        <div className="mb-4 rounded-[var(--radius)] border border-[var(--border)] bg-[var(--danger-bg)] p-4 text-sm text-[var(--danger)] shadow-[var(--shadow)]">
          {error}
        </div>
      )}

      <div className="fo-card overflow-hidden mb-4">
        <div className="fo-card-header">
          <div>
            <h2 className="text-[13.5px] font-semibold text-[var(--text-primary)]">{chartTitle}</h2>
            <p className="text-[11.5px] text-[var(--text-tertiary)] mt-1">Last 6 months</p>
          </div>
          <div className="text-[11.5px] text-[var(--text-tertiary)]">Auto</div>
        </div>
        <div className="px-4 pb-4">
          {loading ? (
            <div className="h-44 sm:h-52 flex items-center justify-center text-[var(--text-tertiary)]">Loading…</div>
          ) : (
            <>
              <MiniLineChart points={trendPoints} />
              {!hasTrendData ? (
                <p className="mt-2 text-center text-[11.5px] text-[var(--text-tertiary)]">
                  No records in the last 6 months — create documents in ERPNext to populate this chart.
                </p>
              ) : null}
            </>
          )}
        </div>
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 mb-6">
        {cards.map((c) => (
          <div
            key={c.label}
            className="relative overflow-hidden rounded-[var(--radius)] border border-[var(--border)] bg-[var(--surface)] p-4 shadow-[var(--shadow)] hover:shadow-[var(--shadow-md)] transition-shadow"
          >
            <div className="text-[11.5px] font-medium text-[var(--text-tertiary)]">{c.label}</div>
            <div className="mt-1 text-[20px] font-semibold text-[var(--text-primary)] tabular-nums" style={{ fontFamily: "var(--font-mono)" }}>
              {c.value}
            </div>
            <div className="absolute bottom-0 left-0 right-0 h-[3px] bg-[var(--surface-2)]">
              <div
                className="h-full"
                style={{
                  width: "72%",
                  background:
                    c.tone === "success"
                      ? "var(--success)"
                      : c.tone === "warning"
                        ? "var(--warning)"
                        : c.tone === "danger"
                          ? "var(--danger)"
                          : "var(--accent)",
                }}
              />
            </div>
          </div>
        ))}
      </div>

      <div className="mb-2">
        <h2 className="text-[13.5px] font-semibold text-[var(--text-primary)] mb-3">Reports &amp; Masters</h2>
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
          {masters.map((m) => (
            <div
              key={m.title}
              className="rounded-[var(--radius)] border border-[var(--border)] bg-[var(--surface)] p-4 hover:bg-[var(--surface-2)] transition-colors shadow-[var(--shadow)]"
            >
              {m.href ? (
                <Link href={m.href} className="block">
                  <div className="text-[13.5px] font-semibold text-[var(--text-primary)]">{m.title}</div>
                  <div className="text-[11.5px] text-[var(--text-tertiary)] mt-1">{m.description}</div>
                </Link>
              ) : (
                <>
                  <div className="text-[13.5px] font-semibold text-[var(--text-primary)]">{m.title}</div>
                  <div className="text-[11.5px] text-[var(--text-tertiary)] mt-1">{m.description}</div>
                </>
              )}
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}


"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { erpFetch } from "@/lib/erpnext/erp-fetch";
import { entityDisplayName } from "@/lib/ux/terms";

const DOCTYPE_ROUTES: Record<string, string> = {
  "Sales Order": "/dashboard/sales/sales-order",
  "Delivery Note": "/dashboard/sales/delivery-note",
  "Sales Invoice": "/dashboard/sales/sales-invoice",
  "Quotation": "/dashboard/sales/quotation",
  "Customer": "/dashboard/sales/customer",
  "Purchase Order": "/dashboard/buying/purchase-order",
  "Purchase Receipt": "/dashboard/buying/purchase-receipt",
  "Material Request": "/dashboard/buying/material-request",
  "Supplier": "/dashboard/buying/supplier",
  "Stock Entry": "/dashboard/stock/stock-entry",
  "Item": "/dashboard/stock/item",
  "Lead": "/dashboard/crm/lead",
  "Opportunity": "/dashboard/crm/opportunity",
};

type LinkGroup = {
  doctype: string;
  count: number;
  items: { name: string; title?: string }[];
};

export function DocConnections({
  doctype,
  name,
  onCreateLinked,
}: {
  doctype: string;
  name: string;
  onCreateLinked?: { label: string; href: string };
}) {
  const [groups, setGroups] = useState<LinkGroup[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    void erpFetch(
      `/api/erpnext/document/connections?doctype=${encodeURIComponent(doctype)}&name=${encodeURIComponent(name)}`
    )
      .then((r) => r.json())
      .then((data) => {
        if (cancelled) return;
        if (data.error) setError(data.error);
        else setGroups(data.groups ?? []);
      })
      .catch((e) => {
        if (!cancelled) setError(e instanceof Error ? e.message : String(e));
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [doctype, name]);

  if (loading) {
    return <p className="text-sm text-[var(--text-tertiary)]">Loading connections…</p>;
  }

  if (error) {
    return <p className="text-sm text-[var(--danger)]">{error}</p>;
  }

  const total = groups.reduce((s, g) => s + g.count, 0);

  return (
    <section className="mt-10 rounded-[var(--radius)] border border-[var(--border)] bg-[var(--surface)] p-6 shadow-[var(--shadow)]">
      <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
        <h2 className="font-medium text-[var(--text-primary)]">Connections</h2>
        {onCreateLinked ? (
          <Link href={onCreateLinked.href} className="fo-btn fo-btn-primary text-xs">
            {onCreateLinked.label}
          </Link>
        ) : null}
      </div>
      {total === 0 ? (
        <p className="text-sm text-[var(--text-tertiary)]">No linked documents.</p>
      ) : (
        <ul className="space-y-4">
          {groups.map((g) => (
            <li key={g.doctype}>
              <p className="text-xs font-semibold uppercase tracking-wide text-[var(--text-tertiary)]">
                {entityDisplayName(g.doctype)} ({g.count})
              </p>
              <ul className="mt-2 space-y-1">
                {g.items.map((item) => {
                  const base = DOCTYPE_ROUTES[g.doctype];
                  const href = base ? `${base}/${encodeURIComponent(item.name)}` : null;
                  return (
                    <li key={item.name}>
                      {href ? (
                        <Link href={href} className="text-sm text-[var(--accent)] hover:underline">
                          {item.title ?? item.name}
                        </Link>
                      ) : (
                        <span className="text-sm">{item.title ?? item.name}</span>
                      )}
                    </li>
                  );
                })}
              </ul>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

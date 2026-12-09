"use client";

import type { ErpDocument } from "@/types/erpnext-meta";

const INR = new Intl.NumberFormat("en-IN", { style: "currency", currency: "INR" });

type TotalsBlockProps = {
  doc: ErpDocument;
};

export function TotalsBlock({ doc }: TotalsBlockProps) {
  const net = Number(doc.net_total ?? doc.total ?? 0);
  const tax = Number(doc.total_taxes_and_charges ?? 0);
  const grand = Number(doc.grand_total ?? net + tax);
  const rounded = Number(doc.rounded_total ?? grand);
  const inWords = typeof doc.in_words === "string" ? doc.in_words : null;

  if (!net && !grand) return null;

  return (
    <div className="fo-card mt-6 max-w-md ml-auto p-4 text-sm">
      <h3 className="mb-3 text-xs font-semibold uppercase tracking-wide text-[var(--text-tertiary)]">Totals</h3>
      <dl className="space-y-2">
        <div className="flex justify-between">
          <dt className="text-[var(--text-secondary)]">Net Total</dt>
          <dd className="tabular-nums font-medium">{INR.format(net)}</dd>
        </div>
        {tax > 0 ? (
          <div className="flex justify-between">
            <dt className="text-[var(--text-secondary)]">Tax Total</dt>
            <dd className="tabular-nums">{INR.format(tax)}</dd>
          </div>
        ) : null}
        <div className="flex justify-between border-t border-[var(--border)] pt-2">
          <dt className="font-medium text-[var(--text-primary)]">Grand Total</dt>
          <dd className="tabular-nums font-semibold">{INR.format(grand)}</dd>
        </div>
        {rounded !== grand ? (
          <div className="flex justify-between">
            <dt className="text-[var(--text-secondary)]">Rounded Total</dt>
            <dd className="tabular-nums">{INR.format(rounded)}</dd>
          </div>
        ) : null}
      </dl>
      {inWords ? (
        <p className="mt-3 text-xs italic text-[var(--text-tertiary)]">{inWords}</p>
      ) : null}
    </div>
  );
}

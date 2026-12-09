import Link from "next/link";

export default function DashboardPage() {
  return (
    <div className="space-y-5">
      <div className="pb-1">
        <div
          className="text-[26px] font-normal tracking-[-0.5px] leading-[1.2] text-[var(--text-primary)]"
          style={{ fontFamily: "var(--font-display)" }}
        >
          Good day, <em className="not-italic text-[var(--accent)]">there</em> 👋
        </div>
        <p className="mt-1 text-[13px] text-[var(--text-secondary)]">
          Here&apos;s what&apos;s happening with your workspace today.
        </p>
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3.5">
        {[
          { label: "ERPNext Health", value: "Online", tone: "success" as const },
          { label: "Sales", value: "Module", tone: "open" as const },
          { label: "Buying", value: "Module", tone: "warning" as const },
          { label: "Stock", value: "Module", tone: "danger" as const },
        ].map((k) => (
          <div
            key={k.label}
            className="relative overflow-hidden rounded-[var(--radius)] border border-[var(--border)] bg-[var(--surface)] p-4 shadow-[var(--shadow)] hover:shadow-[var(--shadow-md)] transition-shadow"
          >
            <div className="text-[11.5px] font-medium text-[var(--text-tertiary)] mb-2">
              {k.label}
            </div>
            <div className="text-[24px] font-medium leading-none tracking-[-0.5px] text-[var(--text-primary)]" style={{ fontFamily: "var(--font-mono)" }}>
              {k.value}
            </div>
            <div className="mt-3 text-[11.5px] text-[var(--text-tertiary)]">
              Quick access
            </div>
            <div className="absolute bottom-0 left-0 right-0 h-[3px] bg-[var(--surface-2)]">
              <div
                className="h-full"
                style={{
                  width: "72%",
                  background:
                    k.tone === "success"
                      ? "var(--success)"
                      : k.tone === "warning"
                        ? "var(--warning)"
                        : k.tone === "danger"
                          ? "var(--danger)"
                          : "var(--accent)",
                }}
              />
            </div>
          </div>
        ))}
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-[2fr_1fr] gap-3.5">
        <div className="fo-card overflow-hidden">
          <div className="fo-card-header">
            <div>
              <div className="text-[13.5px] font-semibold text-[var(--text-primary)]">Modules</div>
              <div className="text-[11.5px] text-[var(--text-tertiary)] mt-0.5">Jump into work</div>
            </div>
            <Link href="/api/health/erpnext" target="_blank" rel="noopener" className="text-[12px] font-medium text-[var(--accent)] hover:underline">
              Health check
            </Link>
          </div>
          <div className="fo-card-body grid grid-cols-1 sm:grid-cols-3 gap-3">
            {[
              { title: "Sales", desc: "Orders, customers, invoices", href: "/dashboard/sales" },
              { title: "Buying", desc: "Suppliers, POs, receipts", href: "/dashboard/buying" },
              { title: "Stock", desc: "Items, warehouses, entries", href: "/dashboard/stock" },
              { title: "CRM", desc: "Leads, opportunities", href: "/dashboard/crm" },
              { title: "Customers", desc: "Master list", href: "/dashboard/sales/customer" },
              { title: "Sales Orders", desc: "Transactional list", href: "/dashboard/sales/sales-order" },
            ].map((c) => (
              <Link
                key={c.title}
                href={c.href}
                className="rounded-[var(--radius)] border border-[var(--border)] bg-[var(--surface)] p-4 hover:bg-[var(--surface-2)] transition-colors"
              >
                <div className="text-[13.5px] font-semibold text-[var(--text-primary)]">{c.title}</div>
                <div className="mt-1 text-[11.5px] text-[var(--text-tertiary)]">{c.desc}</div>
              </Link>
            ))}
          </div>
        </div>

        <div className="fo-card overflow-hidden">
          <div className="fo-card-header">
            <div>
              <div className="text-[13.5px] font-semibold text-[var(--text-primary)]">Tips</div>
              <div className="text-[11.5px] text-[var(--text-tertiary)] mt-0.5">Getting started</div>
            </div>
          </div>
          <div className="fo-card-body space-y-3 text-[12.5px] text-[var(--text-secondary)]">
            <p>Use the left sidebar to navigate modules.</p>
            <p>Lists and forms are meta-driven and proxy ERPNext via `/api/erpnext/*`.</p>
            <p className="text-[var(--text-tertiary)]">
              If something looks off, check your doctype meta endpoint and permissions.
            </p>
          </div>
        </div>
      </div>
    </div>
  );
}

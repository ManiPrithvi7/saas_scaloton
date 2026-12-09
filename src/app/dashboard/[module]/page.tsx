import { redirect, notFound } from "next/navigation";
import { getServerSession } from "next-auth";
import { authOptions } from "@/lib/auth";
import ModuleHubView from "@/components/dashboard/ModuleHubView";
import { MODULE_HUBS } from "@/lib/erpnext/core-doc-routes";
import { findModuleHub, getAllModuleHubsForTenant } from "@/lib/erpnext/module-hubs";
import { getDoctypesForModuleHub } from "@/lib/erpnext/module-nav";
import { getModuleRegistryForPage } from "@/lib/erpnext/module-registry";
import { buildDocHref } from "@/lib/erpnext/slugs";
import { orgIdFromSession } from "@/lib/settings/org-context";
import { assertModuleRouteAccess } from "@/lib/team/route-guard";
import { PageHeader } from "@/components/ui/PageHeader";

export const dynamicParams = true;

export async function generateStaticParams() {
  return MODULE_HUBS.map((h) => ({ module: h.slug }));
}

const MODULE_KPI_CONFIG: Record<
  string,
  {
    chartTitle: string;
    apiEndpoint: string;
    dateField: string;
    amountField: string;
    kpi: { countLabel: string; totalLabel: string; averageLabel: string };
  }
> = {
  sales: {
    chartTitle: "Sales Order Trends",
    apiEndpoint: "/api/erpnext/sales-order",
    dateField: "transaction_date",
    amountField: "grand_total",
    kpi: {
      countLabel: "Sales Orders Count",
      totalLabel: "Total Sales Amount",
      averageLabel: "Average Order Values",
    },
  },
  buying: {
    chartTitle: "Purchase Order Trends",
    apiEndpoint: "/api/erpnext/purchase-order",
    dateField: "transaction_date",
    amountField: "grand_total",
    kpi: {
      countLabel: "Purchase Orders Count",
      totalLabel: "Total Purchase Amount",
      averageLabel: "Average PO Values",
    },
  },
  stock: {
    chartTitle: "Stock Entry Trends",
    apiEndpoint: "/api/erpnext/stock-entry",
    dateField: "posting_date",
    amountField: "total_outgoing_value",
    kpi: {
      countLabel: "Stock Entries Count",
      totalLabel: "Total Outgoing Value",
      averageLabel: "Average Entry Values",
    },
  },
  crm: {
    chartTitle: "Opportunity Trends",
    apiEndpoint: "/api/erpnext/opportunity",
    dateField: "transaction_date",
    amountField: "opportunity_amount",
    kpi: {
      countLabel: "Opportunities Count",
      totalLabel: "Total Opportunity Amount",
      averageLabel: "Average Opportunity Values",
    },
  },
};

export default async function DynamicModuleHubPage({
  params,
}: {
  params: Promise<{ module: string }>;
}) {
  const session = await getServerSession(authOptions);
  if (!session) redirect("/");

  const { module } = await params;
  const registry = await getModuleRegistryForPage(session);
  // The sidebar offers no link in this state; arriving by URL gets the same answer
  // as arriving at a module with nothing readable in it.
  if (!registry) notFound();
  await assertModuleRouteAccess(session, registry, module);

  const orgId = orgIdFromSession(session) ?? "org_default";
  const hubs = await getAllModuleHubsForTenant(registry, orgId);
  const hub = hubs.find((h) => h.slug === module) ?? findModuleHub(registry, module);
  if (!hub) notFound();

  const doctypes = getDoctypesForModuleHub(registry, module);
  if (doctypes.length === 0) notFound();

  const masters = doctypes.map((dt) => ({
    title: dt.label,
    description: dt.name,
    href: buildDocHref(module, dt.slug),
  }));

  // Surface the custom NEFT payment-run tool inside the Accounts hub.
  if (module === "accounts") {
    masters.push({
      title: "Payment Run",
      description: "Batch NEFT payouts for payables & tax",
      href: "/dashboard/accounts/payment-run",
    });
  }

  const kpiConfig = MODULE_KPI_CONFIG[module];
  const subtitle = hub.subtitle ?? (hub.isCustom ? "Custom module" : undefined);

  if (!kpiConfig || hub.isCustom) {
    return (
      <div>
        <PageHeader title={hub.label} description={subtitle} />
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
          {masters.map((m) => (
            <a
              key={m.href}
              href={m.href}
              className="fo-card block p-4 transition-colors hover:bg-[var(--surface-2)]"
            >
              <div className="text-sm font-medium">{m.title}</div>
              <div className="mt-1 text-xs text-[var(--text-tertiary)]">{m.description}</div>
            </a>
          ))}
        </div>
      </div>
    );
  }

  return (
    <ModuleHubView
      title={hub.label}
      subtitle={subtitle ?? hub.subtitle ?? ""}
      chartTitle={kpiConfig.chartTitle}
      apiEndpoint={kpiConfig.apiEndpoint}
      dateField={kpiConfig.dateField}
      amountField={kpiConfig.amountField}
      kpi={kpiConfig.kpi}
      masters={masters}
      moduleSlug={module}
    />
  );
}

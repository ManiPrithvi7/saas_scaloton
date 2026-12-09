import { NextRequest, NextResponse } from "next/server";
import { erpErrorResponse, requireAuth } from "@/lib/erpnext/api-handler";
import { getERPNextClientForSession, type ERPNextClientInstance } from "@/lib/erpnext/client";
import { getCached, setCached } from "@/lib/erpnext/cache";
import { appendCompanyScopeFilter, dataCacheScope, orgCompanyForSession } from "@/lib/erpnext/org-scope";

type ModuleKPI = {
  label: string;
  value: number;
  trend?: number;
  format: "currency" | "qty" | "percent";
};

type ModuleKPIResponse = {
  chartTitle: string;
  dateField: string;
  amountField: string;
  kpis: ModuleKPI[];
  primaryDoctype: string;
};

const MODULE_CONFIG: Record<
  string,
  {
    primaryDoctype: string;
    chartTitle: string;
    dateField: string;
    amountField: string;
    kpis: Array<{ label: string; format: ModuleKPI["format"]; field: "count" | "total" | "average" }>;
  }
> = {
  sales: {
    primaryDoctype: "Sales Order",
    chartTitle: "Sales Order Trends",
    dateField: "transaction_date",
    amountField: "grand_total",
    kpis: [
      { label: "Sales Orders Count", format: "qty", field: "count" },
      { label: "Total Sales Amount", format: "currency", field: "total" },
      { label: "Average Order Values", format: "currency", field: "average" },
    ],
  },
  buying: {
    primaryDoctype: "Purchase Order",
    chartTitle: "Purchase Order Trends",
    dateField: "transaction_date",
    amountField: "grand_total",
    kpis: [
      { label: "Purchase Orders Count", format: "qty", field: "count" },
      { label: "Total Purchase Amount", format: "currency", field: "total" },
      { label: "Average PO Values", format: "currency", field: "average" },
    ],
  },
  stock: {
    primaryDoctype: "Stock Entry",
    chartTitle: "Stock Entry Trends",
    dateField: "posting_date",
    amountField: "total_outgoing_value",
    kpis: [
      { label: "Stock Entries Count", format: "qty", field: "count" },
      { label: "Total Outgoing Value", format: "currency", field: "total" },
      { label: "Average Entry Values", format: "currency", field: "average" },
    ],
  },
  crm: {
    primaryDoctype: "Opportunity",
    chartTitle: "Opportunity Trends",
    dateField: "transaction_date",
    amountField: "opportunity_amount",
    kpis: [
      { label: "Opportunities Count", format: "qty", field: "count" },
      { label: "Total Opportunity Amount", format: "currency", field: "total" },
      { label: "Average Opportunity Values", format: "currency", field: "average" },
    ],
  },
};

/**
 * GET /api/erpnext/method/get-dashboard-kpis?module=sales
 */
export async function GET(request: NextRequest) {
  const session = await requireAuth(request);
  if (!session) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const module = request.nextUrl.searchParams.get("module") ?? "sales";
  const config = MODULE_CONFIG[module] ?? MODULE_CONFIG.sales;
  // Totals computed under one member's key must not answer another's dashboard,
  // and neither may they cross an org — Sales Order is not an org-shared master.
  const cacheKey = `kpis:${dataCacheScope(session, config.primaryDoctype)}:${module}`;
  const cached = getCached<ModuleKPIResponse>(cacheKey);
  if (cached) return NextResponse.json(cached);

  let client: ERPNextClientInstance;
  try {
    client = await getERPNextClientForSession(session);
  } catch (err) {
    const mapped = erpErrorResponse(err);
    if (mapped) return mapped;
    throw err;
  }

  try {
    const company = await orgCompanyForSession(session);
    const startOfMonth = new Date();
    startOfMonth.setDate(1);
    const { data } = await client.list(config.primaryDoctype, {
      fields: ["name", config.amountField],
      filters: appendCompanyScopeFilter(
        config.primaryDoctype,
        [[config.dateField, ">=", startOfMonth.toISOString().slice(0, 10)]],
        company
      ),
      limit_page_length: 100,
    });

    const total = data.reduce<number>((sum, row) => {
      const r = row as Record<string, unknown>;
      return sum + Number(r[config.amountField] ?? 0);
    }, 0);
    const count = data.length;
    const average = count > 0 ? total / count : 0;

    const values = { count, total, average };
    const payload: ModuleKPIResponse = {
      chartTitle: config.chartTitle,
      dateField: config.dateField,
      amountField: config.amountField,
      primaryDoctype: config.primaryDoctype,
      kpis: config.kpis.map((k) => ({
        label: k.label,
        value: values[k.field],
        format: k.format,
      })),
    };

    setCached(cacheKey, payload, 5 * 60 * 1000);
    return NextResponse.json(payload);
  } catch (err) {
    const { status, message } = client.parseError(err);
    return NextResponse.json({ error: message }, { status });
  }
}

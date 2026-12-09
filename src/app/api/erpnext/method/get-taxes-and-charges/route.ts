import { NextRequest, NextResponse } from "next/server";
import { requireAuth } from "@/lib/erpnext/api-handler";
import { getERPNextClientForSession } from "@/lib/erpnext/client";

const SALES_DOCTYPES = new Set(["Sales Order", "Sales Invoice", "Delivery Note", "Quotation"]);
const PURCHASE_DOCTYPES = new Set(["Purchase Order", "Purchase Invoice", "Purchase Receipt"]);

/**
 * POST /api/erpnext/method/get-taxes-and-charges
 * Body: { doctype, tax_template, company, customer?, supplier?, transaction_date?, items? }
 */
export async function POST(request: NextRequest) {
  const session = await requireAuth(request);
  if (!session) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  let body: Record<string, unknown>;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON" }, { status: 400 });
  }

  const doctype = typeof body.doctype === "string" ? body.doctype : "";
  const taxTemplate = typeof body.tax_template === "string" ? body.tax_template : "";
  if (!doctype || !taxTemplate) {
    return NextResponse.json({ error: "Missing doctype or tax_template" }, { status: 400 });
  }

  try {
    const client = await getERPNextClientForSession(session);

    const method = SALES_DOCTYPES.has(doctype)
      ? "erpnext.accounts.doctype.sales_taxes_and_charges_template.sales_taxes_and_charges_template.get_taxes_and_charges"
      : PURCHASE_DOCTYPES.has(doctype)
        ? "erpnext.accounts.doctype.purchase_taxes_and_charges_template.purchase_taxes_and_charges_template.get_taxes_and_charges"
        : "erpnext.accounts.doctype.sales_taxes_and_charges_template.sales_taxes_and_charges_template.get_taxes_and_charges";

    const result = await client.postMethodPath<{ taxes?: unknown[] } | unknown[]>(method, {
      master_doctype: doctype,
      master_name: body.name ?? "",
      tax_template: taxTemplate,
      company: body.company,
      customer: body.customer,
      supplier: body.supplier,
      transaction_date: body.transaction_date,
      items: body.items ?? [],
    });

    if (Array.isArray(result)) {
      return NextResponse.json({ taxes: result });
    }
    if (result && typeof result === "object" && Array.isArray((result as { taxes?: unknown[] }).taxes)) {
      return NextResponse.json(result);
    }
    return NextResponse.json({ taxes: [] });
  } catch (err) {
    const client = await getERPNextClientForSession(session);
    const { status, message } = client.parseError(err);
    return NextResponse.json({ error: message }, { status });
  }
}

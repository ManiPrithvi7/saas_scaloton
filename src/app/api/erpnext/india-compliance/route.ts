import { NextRequest, NextResponse } from "next/server";
import { requireAuth } from "@/lib/erpnext/api-handler";
import { getERPNextClientForSession } from "@/lib/erpnext/client";

/**
 * POST /api/erpnext/india-compliance
 * Body: { action: "e_invoice" | "e_waybill", doctype, name }
 *
 * Thin proxy onto the Resilient Tech `india_compliance` app's whitelisted
 * generation methods. Method paths/signatures can vary slightly by app version;
 * ERPNext errors (incl. "method not found" when the app isn't installed) are
 * surfaced verbatim so the finance user gets an actionable message.
 */

const E_INVOICE_DOCTYPES = new Set(["Sales Invoice"]);
const E_WAYBILL_DOCTYPES = new Set(["Sales Invoice", "Delivery Note"]);

type Action = "e_invoice" | "e_waybill";

export async function POST(request: NextRequest) {
  const session = await requireAuth(request);
  if (!session) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  let body: Record<string, unknown>;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON" }, { status: 400 });
  }

  const action = body.action as Action;
  const doctype = typeof body.doctype === "string" ? body.doctype : "";
  const name = typeof body.name === "string" ? body.name : "";

  if (action !== "e_invoice" && action !== "e_waybill") {
    return NextResponse.json({ error: "Unsupported action" }, { status: 400 });
  }
  if (!doctype || !name) {
    return NextResponse.json({ error: "Missing doctype or name" }, { status: 400 });
  }

  const applicable = action === "e_invoice" ? E_INVOICE_DOCTYPES : E_WAYBILL_DOCTYPES;
  if (!applicable.has(doctype)) {
    return NextResponse.json(
      { error: `${action} is not applicable to ${doctype}` },
      { status: 400 }
    );
  }

  const client = await getERPNextClientForSession(session);

  try {
    if (action === "e_invoice") {
      const result = await client.postMethodPath(
        "india_compliance.gst_india.utils.e_invoice.generate_e_invoice",
        { docname: name }
      );
      return NextResponse.json({ ok: true, result });
    }

    const result = await client.postMethodPath(
      "india_compliance.gst_india.utils.e_waybill.generate_e_waybill",
      { doctype, docname: name }
    );
    return NextResponse.json({ ok: true, result });
  } catch (err) {
    const { status, message } = client.parseError(err);
    const friendly =
      status === 404
        ? "The india_compliance app does not expose this method. Confirm it is installed and configured on your ERPNext site."
        : message;
    return NextResponse.json({ error: friendly }, { status: status === 404 ? 400 : status });
  }
}

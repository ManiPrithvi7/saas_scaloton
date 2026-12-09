import { NextRequest, NextResponse } from "next/server";
import { erpErrorResponse, requireAuth } from "@/lib/erpnext/api-handler";
import { getERPNextClientForSession, type ERPNextClientInstance } from "@/lib/erpnext/client";
import { getCached, setCached } from "@/lib/erpnext/cache";
import { dataCacheScope } from "@/lib/erpnext/org-scope";

/**
 * POST /api/erpnext/method/get-item-details
 * Body: { item_code, doctype?, customer?, supplier?, price_list?, transaction_date?, uom? }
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

  const itemCode = body.item_code;
  if (typeof itemCode !== "string" || !itemCode.trim()) {
    return NextResponse.json({ error: "Missing item_code" }, { status: 400 });
  }

  // The resolved price list follows the caller's company, and the raw body is
  // user-controlled JSON whose braces and colons would otherwise be parsed back
  // as key separators by anything that splits on ":".
  const cacheKey = `item-details:${dataCacheScope(session, "Item")}:${encodeURIComponent(JSON.stringify(body))}`;
  const cached = getCached<unknown>(cacheKey);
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
    const result = await client.postMethodPath<unknown>("erpnext.stock.get_item_details", {
      args: {
        item_code: itemCode,
        doctype: body.doctype,
        customer: body.customer,
        supplier: body.supplier,
        price_list: body.price_list,
        transaction_date: body.transaction_date,
        uom: body.uom,
        qty: body.qty ?? 1,
      },
    });
    setCached(cacheKey, result, 60 * 60 * 1000);
    return NextResponse.json(result);
  } catch (err) {
    const { status, message } = client.parseError(err);
    return NextResponse.json({ error: message }, { status });
  }
}

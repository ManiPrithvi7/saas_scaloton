import { NextRequest, NextResponse } from "next/server";
import { requireAuth } from "@/lib/erpnext/api-handler";
import { getERPNextClientForSession } from "@/lib/erpnext/client";
import { guardDoctypeAndNameForSession } from "@/lib/erpnext/guard-doctype";

/**
 * GET /api/erpnext/print?doctype=Sales%20Order&name=SO-0001&format=Standard
 * Proxies ERPNext PDF generation — never exposes site URL or credentials to the browser.
 */
export async function GET(request: NextRequest) {
  const session = await requireAuth(request);
  if (!session) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const { searchParams } = new URL(request.url);
  const guarded = await guardDoctypeAndNameForSession(searchParams.get("doctype"), searchParams.get("name"), session);
  if (guarded instanceof NextResponse) return guarded;
  const format = searchParams.get("format") ?? undefined;

  try {
    const client = await getERPNextClientForSession(session);
    const buf = await client.downloadPdfBuffer(guarded.doctype, guarded.name, format);
    return new NextResponse(buf, {
      status: 200,
      headers: {
        "Content-Type": "application/pdf",
        "Content-Disposition": `inline; filename="${encodeURIComponent(guarded.name)}.pdf"`,
      },
    });
  } catch (err) {
    const client = await getERPNextClientForSession(session);
    const { status, message } = client.parseError(err);
    return NextResponse.json({ error: message }, { status });
  }
}

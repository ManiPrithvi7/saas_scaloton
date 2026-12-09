import { NextRequest, NextResponse } from "next/server";
import { requireAuth } from "@/lib/erpnext/api-handler";
import { getERPNextClientForSession } from "@/lib/erpnext/client-factory";
import { guardDoctypeAndNameForSession } from "@/lib/erpnext/guard-doctype";

/**
 * GET /api/erpnext/document-attachments?doctype=Sales%20Order&docname=SO-00001
 * Lists File documents attached to the given document.
 */
export async function GET(request: NextRequest) {
  const session = await requireAuth(request);
  if (!session) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const { searchParams } = new URL(request.url);
  const guarded = await guardDoctypeAndNameForSession(
    searchParams.get("doctype"),
    searchParams.get("docname") ?? searchParams.get("name"),
    session
  );
  if (guarded instanceof NextResponse) return guarded;

  try {
    const client = await getERPNextClientForSession(session);
    const allowed = await client.hasPermission(guarded.doctype, guarded.name, "read");
    if (!allowed) {
      return NextResponse.json({ error: "Permission denied" }, { status: 403 });
    }

    const { data, total } = await listFiles(client, guarded.doctype, guarded.name);
    return NextResponse.json({ data, total });
  } catch (err) {
    const client = await getERPNextClientForSession(session);
    const { status, message } = client.parseError(err);
    return NextResponse.json({ error: message }, { status });
  }
}

async function listFiles(
  client: { list: <T>(doctype: string, params?: Record<string, unknown>) => Promise<{ data: T[]; total?: number }> },
  doctype: string,
  name: string
) {
  return client.list("File", {
    filters: [
      ["attached_to_doctype", "=", doctype],
      ["attached_to_name", "=", name],
    ],
    fields: ["name", "file_name", "file_url", "is_private", "creation"],
    limit_page_length: 200,
    order_by: "creation desc",
  } as Record<string, unknown>);
}

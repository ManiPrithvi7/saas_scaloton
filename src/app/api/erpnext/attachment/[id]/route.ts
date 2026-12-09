import { NextRequest, NextResponse } from "next/server";
import { requireAuth } from "@/lib/erpnext/api-handler";
import { getERPNextClientForSession } from "@/lib/erpnext/client-factory";
import { assertPermittedDoctypeForSession } from "@/lib/erpnext/permitted-doctypes";

/**
 * DELETE /api/erpnext/attachment/:id
 * Deletes a File attachment (ERPNext DocType "File") by name.
 */
export async function DELETE(
  request: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  const session = await requireAuth(request);
  if (!session) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const { id } = await context.params;
  if (!id) {
    return NextResponse.json({ error: "Missing attachment id" }, { status: 400 });
  }

  const fileName = decodeURIComponent(id);

  try {
    const client = await getERPNextClientForSession(session);
    const fileDoc = await client.get<{ attached_to_doctype?: string; attached_to_name?: string }>(
      "File",
      fileName
    );
    const parentDoctype = fileDoc.attached_to_doctype;
    const parentName = fileDoc.attached_to_name;

    if (!parentDoctype || !parentName) {
      return NextResponse.json({ error: "Attachment has no parent document" }, { status: 400 });
    }

    const permitted = await assertPermittedDoctypeForSession(session, parentDoctype);
    if (!permitted.ok) {
      return NextResponse.json({ error: permitted.error }, { status: permitted.status });
    }

    const allowed = await client.hasPermission(parentDoctype, parentName, "write");
    if (!allowed) {
      return NextResponse.json({ error: "Permission denied" }, { status: 403 });
    }

    await client.delete("File", fileName);
    return NextResponse.json({ success: true });
  } catch (err) {
    const client = await getERPNextClientForSession(session);
    const { status, message } = client.parseError(err);
    return NextResponse.json({ error: message }, { status });
  }
}

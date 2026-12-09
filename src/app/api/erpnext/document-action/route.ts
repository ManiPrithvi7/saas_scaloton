import { NextRequest, NextResponse } from "next/server";
import { erpErrorResponse, requireAuth } from "@/lib/erpnext/api-handler";
import {
  getERPNextClientForSession,
  type ERPNextClientInstance,
} from "@/lib/erpnext/client";
import { assertPermittedDoctypeForSession } from "@/lib/erpnext/permitted-doctypes";
import { checkDocumentAccess } from "@/lib/erpnext/doc-access";
import { orgCompanyForSession } from "@/lib/erpnext/org-scope";
import { invalidateDocCacheForDocument } from "@/lib/erpnext/cache";
import { hasPermission } from "@/lib/auth/permissions";
import { validateDoctypeParam, validateNameParam } from "@/lib/erpnext/validate-params";

type Action = "submit" | "cancel";

/**
 * POST /api/erpnext/document-action
 * Body: { action: "submit" | "cancel", doctype: string, name: string }
 */
export async function POST(request: NextRequest) {
  const session = await requireAuth(request);
  if (!session) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  let body: { action?: Action; doctype?: string; name?: string };
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON" }, { status: 400 });
  }

  const { action, doctype, name } = body;
  const dtCheck = validateDoctypeParam(doctype);
  if (!dtCheck.ok) return NextResponse.json({ error: dtCheck.error }, { status: dtCheck.status });
  const permitted = await assertPermittedDoctypeForSession(session, dtCheck.doctype);
  if (!permitted.ok) return NextResponse.json({ error: permitted.error }, { status: permitted.status });
  const nameCheck = validateNameParam(name);
  if (!nameCheck.ok) return NextResponse.json({ error: nameCheck.error }, { status: nameCheck.status });
  if (action !== "submit" && action !== "cancel") {
    return NextResponse.json({ error: "Invalid action" }, { status: 400 });
  }

  const userId = session.user?.id ?? session.user?.email ?? "anonymous";
  const company = await orgCompanyForSession(session);

  let client: ERPNextClientInstance;
  try {
    client = await getERPNextClientForSession(session);
  } catch (err) {
    const mapped = erpErrorResponse(err);
    if (mapped) return mapped;
    throw err;
  }

  try {
    // Cancelling reverses a submitted document, so it needs both verbs.
    const [canSubmit, canWrite] = await Promise.all([
      hasPermission(userId, permitted.doctype, "submit"),
      action === "cancel" ? hasPermission(userId, permitted.doctype, "write") : Promise.resolve(true),
    ]);
    if (!canSubmit || !canWrite) {
      return NextResponse.json(
        { error: `No ${action === "cancel" ? "write+submit" : "submit"} permission for ${permitted.doctype}` },
        { status: 403 }
      );
    }

    const access = await checkDocumentAccess(client, {
      doctype: permitted.doctype,
      name: nameCheck.name,
      perm: "submit",
      company,
    });
    if (!access.ok) return NextResponse.json({ error: access.error }, { status: access.status });

    const result =
      action === "submit"
        ? await client.submitDocument(permitted.doctype, nameCheck.name)
        : await client.cancelDocument(permitted.doctype, nameCheck.name);
    // The cached copy was admitted under the previous docstatus.
    invalidateDocCacheForDocument(permitted.doctype, nameCheck.name);
    return NextResponse.json({ message: result });
  } catch (err) {
    const { status, message } = client.parseError(err);
    return NextResponse.json({ error: message }, { status });
  }
}

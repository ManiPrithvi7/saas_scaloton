import { NextRequest, NextResponse } from "next/server";
import { erpErrorResponse, requireAuth } from "@/lib/erpnext/api-handler";
import { getERPNextClientForSession, type ERPNextClientInstance } from "@/lib/erpnext/client";
import { orgCompanyForSession } from "@/lib/erpnext/org-scope";
import { fetchPayables } from "@/lib/erpnext/payment-run/batch";
import { hasPermission } from "@/lib/auth/permissions";
import { orgRoleFromSession } from "@/lib/settings/org-context";
import { isOrgAdminOrManagerRole } from "@/lib/settings/access-shared";

/**
 * GET: list unpaid Purchase Invoices with resolved payee bank details.
 *
 * The company is taken from the session, never from the query string: a client
 * asking for another company's payables would otherwise read their suppliers'
 * bank account numbers. The role and read-permission checks gate the export.
 */
export async function GET(request: NextRequest) {
  const session = await requireAuth(request);
  if (!session) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  if (!isOrgAdminOrManagerRole(orgRoleFromSession(session))) {
    return NextResponse.json(
      { error: "Payment runs require an admin or manager role" },
      { status: 403 }
    );
  }

  const company = await orgCompanyForSession(session);
  if (!company) {
    return NextResponse.json(
      { error: "No company is configured for this organization", code: "org_company_missing" },
      { status: 403 }
    );
  }

  const { searchParams } = new URL(request.url);
  const dueBefore = searchParams.get("due_before")?.trim() || undefined;
  const limit = Number(searchParams.get("limit")) || undefined;

  let client: ERPNextClientInstance;
  try {
    client = await getERPNextClientForSession(session);
  } catch (err) {
    const mapped = erpErrorResponse(err);
    if (mapped) return mapped;
    throw err;
  }

  const userId = session.user.id ?? session.user.email ?? "anonymous";
  try {
    const [canReadInvoice, canReadBank] = await Promise.all([
      hasPermission(userId, "Purchase Invoice", "read"),
      hasPermission(userId, "Bank Account", "read"),
    ]);
    if (!canReadInvoice || !canReadBank) {
      return NextResponse.json(
        { error: "No permission to read Purchase Invoices and Bank Accounts" },
        { status: 403 }
      );
    }
  } catch (err) {
    const mapped = erpErrorResponse(err);
    if (mapped) return mapped;
    const { status, message } = client.parseError(err);
    return NextResponse.json({ error: message }, { status });
  }

  try {
    const rows = await fetchPayables(client, { company, dueBefore, limit });
    return NextResponse.json({ rows });
  } catch (err) {
    const mapped = erpErrorResponse(err);
    if (mapped) return mapped;
    const { status, message } = client.parseError(err);
    return NextResponse.json({ error: message }, { status });
  }
}

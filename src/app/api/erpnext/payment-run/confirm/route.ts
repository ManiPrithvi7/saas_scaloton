import { NextRequest, NextResponse } from "next/server";
import { erpErrorResponse, requireAuth } from "@/lib/erpnext/api-handler";
import { getERPNextClientForSession, type ERPNextClientInstance } from "@/lib/erpnext/client";
import { orgCompanyForSession } from "@/lib/erpnext/org-scope";
import {
  createPaymentEntriesForBatch,
  validatePaymentBatch,
} from "@/lib/erpnext/payment-run/batch";
import type { BatchValidation, PaymentBatch } from "@/lib/erpnext/payment-run/types";
import { hasPermission } from "@/lib/auth/permissions";
import { orgRoleFromSession } from "@/lib/settings/org-context";
import { isOrgAdminOrManagerRole } from "@/lib/settings/access-shared";

type ConfirmRequestBody = {
  batch?: PaymentBatch;
};

/**
 * POST: confirm a batch the bank has processed. Creates and submits a Payment
 * Entry per line, clearing payables against the Bank account in ERPNext.
 *
 * Authorization is server-side: an org admin or manager, the org's own company,
 * ERP-derived invoice state and amounts, and create+submit permission on Payment
 * Entry. Client-supplied amounts are bounded by the ERP outstanding balance;
 * supplier and payee fields are taken from ERP, not from the request.
 */
export async function POST(request: NextRequest) {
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

  let body: ConfirmRequestBody;
  try {
    body = (await request.json()) as ConfirmRequestBody;
  } catch {
    return NextResponse.json({ error: "Invalid JSON body" }, { status: 400 });
  }

  const batch = body.batch;
  if (!batch || !Array.isArray(batch.entries) || batch.entries.length === 0) {
    return NextResponse.json({ error: "Batch has no entries" }, { status: 400 });
  }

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
    const [canCreate, canSubmit, canReadInvoice] = await Promise.all([
      hasPermission(userId, "Payment Entry", "create"),
      hasPermission(userId, "Payment Entry", "submit"),
      hasPermission(userId, "Purchase Invoice", "read"),
    ]);
    if (!canCreate || !canSubmit) {
      return NextResponse.json(
        { error: "No permission to create and submit Payment Entries" },
        { status: 403 }
      );
    }
    if (!canReadInvoice) {
      return NextResponse.json({ error: "No permission to read Purchase Invoices" }, { status: 403 });
    }
  } catch (err) {
    const mapped = erpErrorResponse(err);
    if (mapped) return mapped;
    const { status, message } = client.parseError(err);
    return NextResponse.json({ error: message }, { status });
  }

  let validation: BatchValidation;
  try {
    validation = await validatePaymentBatch(client, batch, company);
  } catch (err) {
    const mapped = erpErrorResponse(err);
    if (mapped) return mapped;
    const { status, message } = client.parseError(err);
    return NextResponse.json({ error: message }, { status });
  }

  if (!validation.valid) {
    return NextResponse.json(
      {
        error: validation.duplicateReference
          ? "This batch has already been confirmed"
          : "Batch failed server-side validation",
        entryErrors: validation.errors,
      },
      { status: validation.duplicateReference ? 409 : 400 }
    );
  }

  const results = await createPaymentEntriesForBatch(client, batch, validation.entries);
  const submitted = results.filter((r) => r.status === "submitted").length;
  const failed = results.filter((r) => r.status === "failed").length;
  return NextResponse.json({ results, summary: { submitted, failed } });
}

import { NextRequest, NextResponse } from "next/server";
import { erpErrorResponse, requireAuth } from "@/lib/erpnext/api-handler";
import { getERPNextClientForSession, type ERPNextClientInstance } from "@/lib/erpnext/client";
import { orgCompanyForSession } from "@/lib/erpnext/org-scope";
import { getBankFileAdapter } from "@/lib/erpnext/payment-run/bank-formats/registry";
import { validatePaymentBatch } from "@/lib/erpnext/payment-run/batch";
import type { BatchValidation, PaymentBatch } from "@/lib/erpnext/payment-run/types";
import { hasPermission } from "@/lib/auth/permissions";
import { orgRoleFromSession } from "@/lib/settings/org-context";
import { isOrgAdminOrManagerRole } from "@/lib/settings/access-shared";

type FileRequestBody = {
  bankFormat?: string;
  batch?: PaymentBatch;
};

/**
 * POST: generate the bank-specific NEFT/CMS file for a payment batch.
 *
 * The exported file contains payee account numbers, so every line is re-resolved
 * against ERPNext first: the caller must be an org admin/manager, every invoice
 * must belong to the org's company and still be outstanding, and the payee
 * account/IFSC are taken from the supplier's Bank Account master rather than
 * from the request body.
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

  let body: FileRequestBody;
  try {
    body = (await request.json()) as FileRequestBody;
  } catch {
    return NextResponse.json({ error: "Invalid JSON body" }, { status: 400 });
  }

  const adapter = getBankFileAdapter(body.bankFormat);
  if (!adapter) {
    return NextResponse.json({ error: `Unknown bank format: ${body.bankFormat ?? "(none)"}` }, { status: 400 });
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

  let validation: BatchValidation;
  try {
    validation = await validatePaymentBatch(client, batch, company, { requirePayeeDetails: true });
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

  const remarksByInvoice = new Map(batch.entries.map((e) => [e.invoice, e.remarks]));
  const sanitized: PaymentBatch = {
    company,
    sourceBankAccount: batch.sourceBankAccount,
    sourceAccountNumber: validation.sourceAccountNumber ?? undefined,
    corporateId: batch.corporateId,
    valueDate: batch.valueDate,
    reference: batch.reference,
    entries: validation.entries.map((e) => ({
      invoice: e.invoice,
      supplier: e.supplier,
      payeeName: e.payeeName ?? "",
      accountNumber: e.accountNumber ?? "",
      ifsc: e.ifsc ?? "",
      amount: e.amount,
      remarks: remarksByInvoice.get(e.invoice),
    })),
  };

  const content = adapter.generate(sanitized);
  const filename = `neft-${adapter.key}-${sanitized.reference || sanitized.valueDate}.${adapter.fileExtension}`;

  return new NextResponse(content, {
    status: 200,
    headers: {
      "Content-Type": `${adapter.contentType}; charset=utf-8`,
      "Content-Disposition": `attachment; filename="${filename}"`,
    },
  });
}

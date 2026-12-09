import { NextRequest, NextResponse } from "next/server";
import { erpErrorResponse, requireAuth } from "@/lib/erpnext/api-handler";
import {
  getERPNextClientForSession,
  type ERPNextClientInstance,
} from "@/lib/erpnext/client-factory";
import { guardDoctypeAndNameForSession } from "@/lib/erpnext/guard-doctype";
import { assertPermittedDoctypeForSession } from "@/lib/erpnext/permitted-doctypes";
import { hasPermission } from "@/lib/auth/permissions";
import { invalidateDocCacheForDocument } from "@/lib/erpnext/cache";
import {
  appendCompanyScopeFilter,
  docInCompanyScope,
  orgCompanyForSession,
} from "@/lib/erpnext/org-scope";
import { validateNameParam } from "@/lib/erpnext/validate-params";
import type { SalesOrderDoc } from "@/types/erpnext-documents";

const DOCTYPE = "Sales Order";

function userIdFromSession(session: NonNullable<Awaited<ReturnType<typeof requireAuth>>>): string {
  return session.user?.id ?? session.user?.email ?? "anonymous";
}

/**
 * Resolves the caller's ERP client, mapping a credential failure to the same
 * 403 the generic document route returns instead of letting it become a 500.
 */
async function clientOr500(
  session: NonNullable<Awaited<ReturnType<typeof requireAuth>>>
): Promise<ERPNextClientInstance | NextResponse> {
  try {
    return await getERPNextClientForSession(session);
  } catch (err) {
    const mapped = erpErrorResponse(err);
    if (mapped) return mapped;
    throw err;
  }
}

/**
 * GET /api/erpnext/sales-order
 * - ?name=SO-00001 → single document
 * - no name → list with optional limit_page_length, limit_start, order_by, fields, filters (JSON string)
 *
 * Company scoping is the row-level boundary of a shared ERP site: without it a
 * caller could list or name-read another organization's orders.
 */
export async function GET(request: NextRequest) {
  const session = await requireAuth(request);
  if (!session) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const permitted = await assertPermittedDoctypeForSession(session, DOCTYPE);
  if (!permitted.ok) {
    return NextResponse.json({ error: permitted.error }, { status: permitted.status });
  }

  const userId = userIdFromSession(session);
  const canRead = await hasPermission(userId, DOCTYPE, "read");
  if (!canRead) {
    return NextResponse.json({ error: `No read permission for ${DOCTYPE}` }, { status: 403 });
  }

  const client = await clientOr500(session);
  if (client instanceof NextResponse) return client;

  const company = await orgCompanyForSession(session);
  const { searchParams } = new URL(request.url);
  return handleGetWithClient(client, searchParams, company);
}

async function handleGetWithClient(
  client: ERPNextClientInstance,
  searchParams: URLSearchParams,
  company: string | null
): Promise<NextResponse> {
  const name = searchParams.get("name");

  try {
    if (name) {
      const nm = validateNameParam(name);
      if (!nm.ok) return NextResponse.json({ error: nm.error }, { status: nm.status });
      const doc = await client.get<SalesOrderDoc>(DOCTYPE, nm.name);
      if (!docInCompanyScope(DOCTYPE, doc, company)) {
        return NextResponse.json({ error: `${DOCTYPE} not found` }, { status: 404 });
      }
      return NextResponse.json(doc);
    }

    const limit = Math.min(Number(searchParams.get("limit_page_length")) || 20, 100);
    const limitStart = Number(searchParams.get("limit_start")) || 0;
    const orderBy = searchParams.get("order_by") || "modified desc";
    const fieldsParam = searchParams.get("fields");
    const filtersParam = searchParams.get("filters");

    const params: Parameters<typeof client.list>[1] = {
      limit_page_length: limit,
      limit_start: limitStart,
      order_by: orderBy,
    };
    if (fieldsParam) {
      try {
        params.fields = JSON.parse(fieldsParam) as string[];
      } catch {
        params.fields = ["name", "customer", "transaction_date", "grand_total", "status", "docstatus"];
      }
    } else {
      params.fields = ["name", "customer", "transaction_date", "grand_total", "status", "docstatus"];
    }
    if (filtersParam) {
      try {
        params.filters = JSON.parse(filtersParam) as (string | number | boolean | null)[][];
      } catch {
        // ignore invalid filters
      }
    }
    params.filters = appendCompanyScopeFilter(DOCTYPE, params.filters, company);

    const { data, total } = await client.list(DOCTYPE, params);
    return NextResponse.json({ data, total });
  } catch (err) {
    const { status, message } = client.parseError(err);
    return NextResponse.json({ error: message }, { status });
  }
}

export async function POST(request: NextRequest) {
  const session = await requireAuth(request);
  if (!session) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const permitted = await assertPermittedDoctypeForSession(session, DOCTYPE);
  if (!permitted.ok) {
    return NextResponse.json({ error: permitted.error }, { status: permitted.status });
  }

  const userId = userIdFromSession(session);
  const canCreate = await hasPermission(userId, DOCTYPE, "create");
  if (!canCreate) {
    return NextResponse.json({ error: `No create permission for ${DOCTYPE}` }, { status: 403 });
  }

  const company = await orgCompanyForSession(session);
  let body: Record<string, unknown>;
  try {
    body = (await request.json()) as Record<string, unknown>;
  } catch {
    return NextResponse.json({ error: "Invalid JSON" }, { status: 400 });
  }

  const client = await clientOr500(session);
  if (client instanceof NextResponse) return client;

  try {
    const payload: Record<string, unknown> = { docstatus: 0, ...body };
    if (company) {
      if (typeof payload.company === "string" && payload.company.trim() !== company) {
        return NextResponse.json(
          { error: `Cannot create ${DOCTYPE} outside your organization` },
          { status: 403 }
        );
      }
      payload.company = company;
    }
    const result = await client.create(DOCTYPE, payload);
    const created = result as { name?: string };
    if (created?.name) invalidateDocCacheForDocument(DOCTYPE, created.name);
    return NextResponse.json(result);
  } catch (err) {
    const { status, message } = client.parseError(err);
    return NextResponse.json({ error: message }, { status });
  }
}

export async function PATCH(request: NextRequest) {
  const session = await requireAuth(request);
  if (!session) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const permitted = await assertPermittedDoctypeForSession(session, DOCTYPE);
  if (!permitted.ok) {
    return NextResponse.json({ error: permitted.error }, { status: permitted.status });
  }

  const nameCheck = validateNameParam(request.nextUrl.searchParams.get("name"));
  if (!nameCheck.ok) {
    return NextResponse.json({ error: nameCheck.error }, { status: nameCheck.status });
  }

  const userId = userIdFromSession(session);
  const canWrite = await hasPermission(userId, DOCTYPE, "write");
  if (!canWrite) {
    return NextResponse.json({ error: `No write permission for ${DOCTYPE}` }, { status: 403 });
  }

  const company = await orgCompanyForSession(session);
  let body: Record<string, unknown>;
  try {
    body = (await request.json()) as Record<string, unknown>;
  } catch {
    return NextResponse.json({ error: "Invalid JSON" }, { status: 400 });
  }

  const client = await clientOr500(session);
  if (client instanceof NextResponse) return client;

  try {
    let existing: unknown;
    try {
      existing = await client.get(DOCTYPE, nameCheck.name);
    } catch {
      return NextResponse.json({ error: `${DOCTYPE} not found` }, { status: 404 });
    }
    if (!docInCompanyScope(DOCTYPE, existing, company)) {
      return NextResponse.json({ error: `${DOCTYPE} not found` }, { status: 404 });
    }
    if (typeof body.company === "string" && body.company.trim() !== company) {
      return NextResponse.json(
        { error: `Cannot move ${DOCTYPE} outside your organization` },
        { status: 403 }
      );
    }
    const result = await client.update(DOCTYPE, nameCheck.name, body);
    invalidateDocCacheForDocument(DOCTYPE, nameCheck.name);
    return NextResponse.json(result);
  } catch (err) {
    const { status, message } = client.parseError(err);
    return NextResponse.json({ error: message }, { status });
  }
}

export async function DELETE(request: NextRequest) {
  const session = await requireAuth(request);
  if (!session) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const guarded = await guardDoctypeAndNameForSession(DOCTYPE, request.nextUrl.searchParams.get("name"), session);
  if (guarded instanceof NextResponse) return guarded;

  const userId = userIdFromSession(session);
  const canDelete = await hasPermission(userId, DOCTYPE, "delete");
  if (!canDelete) {
    return NextResponse.json({ error: `No delete permission for ${DOCTYPE}` }, { status: 403 });
  }

  const company = await orgCompanyForSession(session);
  const client = await clientOr500(session);
  if (client instanceof NextResponse) return client;

  try {
    let existing: unknown;
    try {
      existing = await client.get(guarded.doctype, guarded.name);
    } catch {
      return NextResponse.json({ error: `${guarded.doctype} not found` }, { status: 404 });
    }
    if (!docInCompanyScope(guarded.doctype, existing, company)) {
      return NextResponse.json({ error: `${guarded.doctype} not found` }, { status: 404 });
    }
    await client.delete(guarded.doctype, guarded.name);
    invalidateDocCacheForDocument(guarded.doctype, guarded.name);
    return NextResponse.json({ success: true });
  } catch (err) {
    const { status, message } = client.parseError(err);
    return NextResponse.json({ error: message }, { status });
  }
}

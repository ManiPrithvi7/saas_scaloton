import { NextRequest, NextResponse } from "next/server";
import { getAppSession } from "@/lib/auth";
import {
  ErpTransientError,
  MissingErpnextCredentialsError,
  getERPNextClientForSession,
  type ERPNextClientInstance,
} from "@/lib/erpnext/client";
import { assertPermittedDoctypeForSession } from "@/lib/erpnext/permitted-doctypes";
import { hasPermission } from "@/lib/auth/permissions";
import { invalidateDocCacheForDocument } from "@/lib/erpnext/cache";
import {
  appendCompanyScopeFilter,
  docInCompanyScope,
  isCompanyScoped,
  orgCompanyForSession,
} from "@/lib/erpnext/org-scope";
import { SecretDecryptError } from "@/lib/users/crypto";

export function requireAuth(request?: NextRequest) {
  return getAppSession(request);
}

/** Maps identity/availability failures to a fail-closed HTTP response. */
export function erpErrorResponse(err: unknown): NextResponse | null {
  if (err instanceof MissingErpnextCredentialsError) {
    return NextResponse.json(
      { error: err.message, code: err.code },
      { status: 403 }
    );
  }
  if (err instanceof SecretDecryptError) {
    return NextResponse.json(
      { error: err.message, code: err.code },
      { status: 403 }
    );
  }
  if (err instanceof ErpTransientError) {
    return NextResponse.json(
      { error: err.message, code: "erpnext_unavailable" },
      { status: 503 }
    );
  }
  return null;
}

type Scope = { userId: string; company: string | null };

async function requestScope(session: NonNullable<Awaited<ReturnType<typeof requireAuth>>>): Promise<Scope> {
  return {
    userId: session.user.id ?? session.user.email ?? "anonymous",
    company: await orgCompanyForSession(session),
  };
}

async function clientOrResponse(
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

export async function handleList(
  doctype: string,
  request: NextRequest,
  defaultFields: string[] = ["name", "modified"]
) {
  const session = await requireAuth(request);
  if (!session) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const permitted = await assertPermittedDoctypeForSession(session, doctype);
  if (!permitted.ok) {
    return NextResponse.json({ error: permitted.error }, { status: permitted.status });
  }

  const scope = await requestScope(session);
  if (!(await hasPermission(scope.userId, doctype, "read"))) {
    return NextResponse.json({ error: `No read permission for ${doctype}` }, { status: 403 });
  }

  const client = await clientOrResponse(session);
  if (client instanceof NextResponse) return client;

  const { searchParams } = new URL(request.url);
  const name = searchParams.get("name");

  if (name) {
    try {
      const doc = await client.get(doctype, name);
      if (!docInCompanyScope(doctype, doc, scope.company)) {
        return NextResponse.json({ error: `${doctype} not found` }, { status: 404 });
      }
      return NextResponse.json(doc);
    } catch (err) {
      const { status, message } = client.parseError(err);
      return NextResponse.json({ error: message }, { status });
    }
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
    fields: defaultFields,
  };
  if (fieldsParam) {
    try {
      params.fields = JSON.parse(fieldsParam) as string[];
    } catch {
      params.fields = defaultFields;
    }
  }
  if (filtersParam) {
    try {
      params.filters = JSON.parse(filtersParam) as (string | number | boolean | null)[][];
    } catch {
      // ignore
    }
  }
  params.filters = appendCompanyScopeFilter(doctype, params.filters, scope.company);

  try {
    const { data, total } = await client.list(doctype, params);
    return NextResponse.json({ data, total });
  } catch (err) {
    const { status, message } = client.parseError(err);
    return NextResponse.json({ error: message }, { status });
  }
}

export async function handleCreate(doctype: string, request: NextRequest) {
  const session = await requireAuth(request);
  if (!session) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const permitted = await assertPermittedDoctypeForSession(session, doctype);
  if (!permitted.ok) {
    return NextResponse.json({ error: permitted.error }, { status: permitted.status });
  }

  const scope = await requestScope(session);
  if (!(await hasPermission(scope.userId, doctype, "create"))) {
    return NextResponse.json({ error: `No create permission for ${doctype}` }, { status: 403 });
  }

  const client = await clientOrResponse(session);
  if (client instanceof NextResponse) return client;

  try {
    const body = (await request.json()) as Record<string, unknown>;
    if (isCompanyScoped(doctype) && scope.company) {
      if (typeof body.company === "string" && body.company.trim() !== scope.company) {
        return NextResponse.json(
          { error: `Cannot create ${doctype} outside your organization` },
          { status: 403 }
        );
      }
      body.company = scope.company;
      if (doctype === "Company") body.name = scope.company;
    }
    const result = await client.create(doctype, body);
    const created = result as { name?: string };
    if (created?.name) invalidateDocCacheForDocument(doctype, created.name);
    return NextResponse.json(result);
  } catch (err) {
    const { status, message } = client.parseError(err);
    return NextResponse.json({ error: message }, { status });
  }
}

export async function handleUpdate(doctype: string, request: NextRequest) {
  const session = await requireAuth(request);
  if (!session) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const permitted = await assertPermittedDoctypeForSession(session, doctype);
  if (!permitted.ok) {
    return NextResponse.json({ error: permitted.error }, { status: permitted.status });
  }

  const name = request.nextUrl.searchParams.get("name");
  if (!name) return NextResponse.json({ error: "Missing name" }, { status: 400 });

  const scope = await requestScope(session);
  if (!(await hasPermission(scope.userId, doctype, "write"))) {
    return NextResponse.json({ error: `No write permission for ${doctype}` }, { status: 403 });
  }

  const client = await clientOrResponse(session);
  if (client instanceof NextResponse) return client;

  try {
    const body = (await request.json()) as Record<string, unknown>;
    if (isCompanyScoped(doctype) && scope.company) {
      let existing: unknown;
      try {
        existing = await client.get(doctype, name);
      } catch {
        return NextResponse.json({ error: `${doctype} not found` }, { status: 404 });
      }
      if (!docInCompanyScope(doctype, existing, scope.company)) {
        return NextResponse.json({ error: `${doctype} not found` }, { status: 404 });
      }
      if (doctype !== "Company" && typeof body.company === "string" && body.company.trim() !== scope.company) {
        return NextResponse.json(
          { error: `Cannot move ${doctype} outside your organization` },
          { status: 403 }
        );
      }
    }
    const result = await client.update(doctype, name, body);
    invalidateDocCacheForDocument(doctype, name);
    return NextResponse.json(result);
  } catch (err) {
    const { status, message } = client.parseError(err);
    return NextResponse.json({ error: message }, { status });
  }
}

export async function handleDelete(doctype: string, request: NextRequest) {
  const session = await requireAuth(request);
  if (!session) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const permitted = await assertPermittedDoctypeForSession(session, doctype);
  if (!permitted.ok) {
    return NextResponse.json({ error: permitted.error }, { status: permitted.status });
  }

  const name = request.nextUrl.searchParams.get("name");
  if (!name) return NextResponse.json({ error: "Missing name" }, { status: 400 });

  const scope = await requestScope(session);
  if (!(await hasPermission(scope.userId, doctype, "delete"))) {
    return NextResponse.json({ error: `No delete permission for ${doctype}` }, { status: 403 });
  }

  const client = await clientOrResponse(session);
  if (client instanceof NextResponse) return client;

  try {
    if (isCompanyScoped(doctype) && scope.company) {
      let existing: unknown;
      try {
        existing = await client.get(doctype, name);
      } catch {
        return NextResponse.json({ error: `${doctype} not found` }, { status: 404 });
      }
      if (!docInCompanyScope(doctype, existing, scope.company)) {
        return NextResponse.json({ error: `${doctype} not found` }, { status: 404 });
      }
    }
    await client.delete(doctype, name);
    invalidateDocCacheForDocument(doctype, name);
    return NextResponse.json({ success: true });
  } catch (err) {
    const { status, message } = client.parseError(err);
    return NextResponse.json({ error: message }, { status });
  }
}

import { NextRequest, NextResponse } from "next/server";
import type { Session } from "next-auth";
import { erpErrorResponse, requireAuth } from "@/lib/erpnext/api-handler";
import {
  getERPNextClientForSession,
  type ERPNextClientInstance,
  type ListParams,
} from "@/lib/erpnext/client";
import { hasPermission } from "@/lib/auth/permissions";
import { assertPermittedDoctypeForSession } from "@/lib/erpnext/permitted-doctypes";
import {
  getCached,
  invalidateDocCacheForDocument,
  setCached,
  docCacheKey,
} from "@/lib/erpnext/cache";
import { orgIdFromSession } from "@/lib/settings/org-context";
import {
  appendCompanyScopeFilter,
  docInCompanyScope,
  isCompanyScoped,
  orgCompanyForSession,
} from "@/lib/erpnext/org-scope";
import {
  rejectUnknownQueryKeys,
  validateDoctypeParam,
  validateNameParam,
} from "@/lib/erpnext/validate-params";

const DEFAULT_FIELDS = ["name", "modified"];
const SITE_NAME = process.env.ERNEXT_SITE_NAME ?? "frontend";

function userIdFromSession(session: Session): string {
  return session.user?.id ?? session.user?.email ?? "anonymous";
}

type RequestScope = {
  userId: string;
  orgId: string;
  company: string | null;
};

async function requestScope(session: Session): Promise<RequestScope> {
  return {
    userId: userIdFromSession(session),
    orgId: orgIdFromSession(session) ?? "org_default",
    company: await orgCompanyForSession(session),
  };
}

/**
 * Generic document GET: single doc when `name` is set, otherwise list.
 * Query: doctype (required), name?, fields?, filters?, limit_page_length?, limit_start?, order_by?
 */
export async function handleDocumentGet(request: NextRequest) {
  const session = await requireAuth(request);
  if (!session) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const { searchParams } = new URL(request.url);
  const unknown = rejectUnknownQueryKeys(searchParams);
  if (!unknown.ok) return NextResponse.json({ error: unknown.error }, { status: unknown.status });

  const dtCheck = validateDoctypeParam(searchParams.get("doctype"));
  if (!dtCheck.ok) return NextResponse.json({ error: dtCheck.error }, { status: dtCheck.status });
  const permitted = await assertPermittedDoctypeForSession(session, dtCheck.doctype);
  if (!permitted.ok) return NextResponse.json({ error: permitted.error }, { status: permitted.status });
  const doctype = permitted.doctype;

  const scope = await requestScope(session);
  const canRead = await hasPermission(scope.userId, doctype, "read");
  if (!canRead) {
    return NextResponse.json({ error: `No read permission for ${doctype}` }, { status: 403 });
  }

  let client: ERPNextClientInstance;
  try {
    client = await getERPNextClientForSession(session);
  } catch (err) {
    const mapped = erpErrorResponse(err);
    if (mapped) return mapped;
    throw err;
  }
  return handleDocumentGetWithClient(client, searchParams, doctype, scope);
}

async function handleDocumentGetWithClient(
  client: ERPNextClientInstance,
  searchParams: URLSearchParams,
  doctype: string,
  scope: RequestScope
): Promise<NextResponse> {
  const nameParam = searchParams.get("name");
  if (nameParam) {
    const nameCheck = validateNameParam(nameParam);
    if (!nameCheck.ok) return NextResponse.json({ error: nameCheck.error }, { status: nameCheck.status });
    const name = nameCheck.name;
    const cacheKey = docCacheKey({
      site: SITE_NAME,
      orgId: scope.orgId,
      userId: scope.userId,
      doctype,
      name,
    });
    const cached = getCached<unknown>(cacheKey);
    if (cached !== null && docInCompanyScope(doctype, cached, scope.company)) {
      return NextResponse.json(cached);
    }
    try {
      const doc = await client.get(doctype, name);
      if (!docInCompanyScope(doctype, doc, scope.company)) {
        return NextResponse.json({ error: `${doctype} not found` }, { status: 404 });
      }
      const d = doc as { docstatus?: number };
      if (Number(d.docstatus) === 1) {
        setCached(cacheKey, doc, 10 * 60 * 1000);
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

  const params: ListParams = {
    limit_page_length: limit,
    limit_start: limitStart,
    order_by: orderBy,
    fields: DEFAULT_FIELDS,
  };
  if (fieldsParam) {
    try {
      params.fields = JSON.parse(fieldsParam) as string[];
    } catch {
      params.fields = DEFAULT_FIELDS;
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

export async function handleDocumentPost(request: NextRequest) {
  const session = await requireAuth(request);
  if (!session) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const { searchParams } = new URL(request.url);
  const dtCheck = validateDoctypeParam(searchParams.get("doctype"));
  if (!dtCheck.ok) return NextResponse.json({ error: dtCheck.error }, { status: dtCheck.status });
  const permitted = await assertPermittedDoctypeForSession(session, dtCheck.doctype);
  if (!permitted.ok) return NextResponse.json({ error: permitted.error }, { status: permitted.status });

  const scope = await requestScope(session);
  const canCreate = await hasPermission(scope.userId, permitted.doctype, "create");
  if (!canCreate) {
    return NextResponse.json({ error: `No create permission for ${permitted.doctype}` }, { status: 403 });
  }

  let client: ERPNextClientInstance;
  try {
    client = await getERPNextClientForSession(session);
  } catch (err) {
    const mapped = erpErrorResponse(err);
    if (mapped) return mapped;
    throw err;
  }

  try {
    const body = (await request.json()) as Record<string, unknown>;
    const payload: Record<string, unknown> = { docstatus: 0, ...body };
    if (isCompanyScoped(permitted.doctype) && scope.company) {
      if (typeof payload.company === "string" && payload.company.trim() !== scope.company) {
        return NextResponse.json(
          { error: `Cannot create ${permitted.doctype} outside your organization` },
          { status: 403 }
        );
      }
      payload.company = scope.company;
      if (permitted.doctype === "Company") payload.name = scope.company;
    }
    const result = await client.create(permitted.doctype, payload);
    const created = result as { name?: string };
    if (created?.name) invalidateDocCacheForDocument(permitted.doctype, created.name);
    return NextResponse.json(result);
  } catch (err) {
    const { status, message } = client.parseError(err);
    return NextResponse.json({ error: message }, { status });
  }
}

export async function handleDocumentPut(request: NextRequest) {
  const session = await requireAuth(request);
  if (!session) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const { searchParams } = new URL(request.url);
  const dtCheck = validateDoctypeParam(searchParams.get("doctype"));
  if (!dtCheck.ok) return NextResponse.json({ error: dtCheck.error }, { status: dtCheck.status });
  const permitted = await assertPermittedDoctypeForSession(session, dtCheck.doctype);
  if (!permitted.ok) return NextResponse.json({ error: permitted.error }, { status: permitted.status });
  const nameCheck = validateNameParam(searchParams.get("name"));
  if (!nameCheck.ok) return NextResponse.json({ error: nameCheck.error }, { status: nameCheck.status });

  const scope = await requestScope(session);
  const canWrite = await hasPermission(scope.userId, permitted.doctype, "write");
  if (!canWrite) {
    return NextResponse.json({ error: `No write permission for ${permitted.doctype}` }, { status: 403 });
  }

  let client: ERPNextClientInstance;
  try {
    client = await getERPNextClientForSession(session);
  } catch (err) {
    const mapped = erpErrorResponse(err);
    if (mapped) return mapped;
    throw err;
  }

  try {
    const body = (await request.json()) as Record<string, unknown>;
    if (isCompanyScoped(permitted.doctype) && scope.company) {
      let existing: unknown;
      try {
        existing = await client.get(permitted.doctype, nameCheck.name);
      } catch {
        return NextResponse.json({ error: `${permitted.doctype} not found` }, { status: 404 });
      }
      if (!docInCompanyScope(permitted.doctype, existing, scope.company)) {
        return NextResponse.json({ error: `${permitted.doctype} not found` }, { status: 404 });
      }
      if (permitted.doctype !== "Company" && typeof body.company === "string" && body.company.trim() !== scope.company) {
        return NextResponse.json(
          { error: `Cannot move ${permitted.doctype} outside your organization` },
          { status: 403 }
        );
      }
    }
    const result = await client.update(permitted.doctype, nameCheck.name, body);
    invalidateDocCacheForDocument(permitted.doctype, nameCheck.name);
    return NextResponse.json(result);
  } catch (err) {
    const { status, message } = client.parseError(err);
    return NextResponse.json({ error: message }, { status });
  }
}

export async function handleDocumentDelete(request: NextRequest) {
  const session = await requireAuth(request);
  if (!session) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const { searchParams } = new URL(request.url);
  const dtCheck = validateDoctypeParam(searchParams.get("doctype"));
  if (!dtCheck.ok) return NextResponse.json({ error: dtCheck.error }, { status: dtCheck.status });
  const permitted = await assertPermittedDoctypeForSession(session, dtCheck.doctype);
  if (!permitted.ok) return NextResponse.json({ error: permitted.error }, { status: permitted.status });
  const nameCheck = validateNameParam(searchParams.get("name"));
  if (!nameCheck.ok) return NextResponse.json({ error: nameCheck.error }, { status: nameCheck.status });

  const scope = await requestScope(session);
  const canDelete = await hasPermission(scope.userId, permitted.doctype, "delete");
  if (!canDelete) {
    return NextResponse.json({ error: `No delete permission for ${permitted.doctype}` }, { status: 403 });
  }

  let client: ERPNextClientInstance;
  try {
    client = await getERPNextClientForSession(session);
  } catch (err) {
    const mapped = erpErrorResponse(err);
    if (mapped) return mapped;
    throw err;
  }

  try {
    if (isCompanyScoped(permitted.doctype) && scope.company) {
      let existing: unknown;
      try {
        existing = await client.get(permitted.doctype, nameCheck.name);
      } catch {
        return NextResponse.json({ error: `${permitted.doctype} not found` }, { status: 404 });
      }
      if (!docInCompanyScope(permitted.doctype, existing, scope.company)) {
        return NextResponse.json({ error: `${permitted.doctype} not found` }, { status: 404 });
      }
    }
    await client.delete(permitted.doctype, nameCheck.name);
    invalidateDocCacheForDocument(permitted.doctype, nameCheck.name);
    return NextResponse.json({ success: true });
  } catch (err) {
    const { status, message } = client.parseError(err);
    return NextResponse.json({ error: message }, { status });
  }
}

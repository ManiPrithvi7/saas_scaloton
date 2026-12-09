import type { NextRequest } from "next/server";
import { NextResponse } from "next/server";
import { getERPNextClientForSession, type ERPNextClientInstance } from "@/lib/erpnext/client";
import { erpErrorResponse } from "@/lib/erpnext/api-handler";
import { invalidateDocCacheForDocument } from "@/lib/erpnext/cache";
import { rejectUnknownQueryKeys } from "@/lib/erpnext/validate-params";
import { orgCompanyForSession } from "@/lib/erpnext/org-scope";
import { requireSession } from "@/lib/modules/api-auth";
import { RESERVE_DOCTYPE, fetchInbox, fetchOperation, fetchPools, fetchRelease, postExecute, toReserveError } from "@/lib/reserves/client";
import { validateExecuteBody } from "@/lib/reserves/contract";

const QUERY_KEYS = new Set(["release", "operation", "item", "limit", "cursor"]);
const DEFAULT_LIMIT = 25;
const MAX_LIMIT = 100;

/**
 * Reserve Release state is owned by the extension, so the browser never posts a
 * document: it names one of the fixed methods and the caller's own ERP identity
 * decides what that method is allowed to answer. `company` always comes from the
 * session mapping, never from the request.
 */
async function scope(request: NextRequest) {
  const session = await requireSession(request);
  if (session instanceof NextResponse) return { response: session } as const;

  const company = await orgCompanyForSession(session);
  if (!company) {
    return {
      response: NextResponse.json(
        { error: { code: "UNAVAILABLE", message: "No ERPNext company is mapped to this organization.", retryable: false } },
        { status: 503 }
      ),
    } as const;
  }

  let client: ERPNextClientInstance;
  try {
    client = await getERPNextClientForSession(session);
  } catch (err) {
    const mapped = erpErrorResponse(err);
    if (mapped) return { response: mapped } as const;
    throw err;
  }
  return { session, client, company } as const;
}

function failure(err: unknown) {
  const failure_ = toReserveError(err);
  return NextResponse.json({ error: failure_ }, { status: failure_.status });
}

export async function GET(request: NextRequest) {
  const scoped = await scope(request);
  if ("response" in scoped) return scoped.response;

  const invalid = rejectUnknownQueryKeys(request.nextUrl.searchParams, QUERY_KEYS);
  if (!invalid.ok) return NextResponse.json({ error: invalid.error }, { status: invalid.status });

  const query = request.nextUrl.searchParams;
  const release = query.get("release")?.trim();
  const operation = query.get("operation")?.trim();
  const item = query.get("item")?.trim();
  const cursor = query.get("cursor")?.trim() || null;

  try {
    if (release) {
      const result = await fetchRelease(scoped.client, release);
      if (!result.data) return NextResponse.json({ error: { code: "NOT_FOUND", message: "Release not found.", retryable: false } }, { status: 404 });
      return NextResponse.json({ status: "ok", revision: result.revision, state: result.data.state, native_refs: result.data.nativeRefs, data: result.data });
    }
    if (operation) {
      const result = await fetchOperation(scoped.client, operation);
      return NextResponse.json({ status: "ok", revision: result.revision, state: result.state, operation_key: result.data.operationKey, native_refs: result.nativeRefs, data: result.data });
    }
    if (item) {
      const result = await fetchPools(scoped.client, { company: scoped.company, itemCode: item });
      return NextResponse.json({ status: "ok", revision: null, operation_key: null, state: null, native_refs: result.nativeRefs, data: result.data });
    }
    const limit = Math.min(Number(query.get("limit")) || DEFAULT_LIMIT, MAX_LIMIT);
    const result = await fetchInbox(scoped.client, { company: scoped.company, limit, cursor });
    return NextResponse.json({
      status: "ok",
      revision: null,
      operation_key: null,
      state: null,
      native_refs: result.nativeRefs,
      data: result.data,
      next_cursor: result.nextCursor,
    });
  } catch (err) {
    return failure(err);
  }
}

export async function POST(request: NextRequest) {
  const scoped = await scope(request);
  if ("response" in scoped) return scoped.response;

  let raw: unknown;
  try {
    raw = await request.json();
  } catch {
    return NextResponse.json({ error: { code: "INVALID_INPUT", message: "Invalid JSON", retryable: false } }, { status: 400 });
  }

  const body = validateExecuteBody(raw);
  if (!body.ok) {
    return NextResponse.json({ error: { code: "INVALID_INPUT", message: body.error, retryable: false } }, { status: body.status });
  }

  try {
    // `execute` takes no company: the extension resolves it from the caller's scope.
    const result = await postExecute(scoped.client, body.value);
    // Any generic read path that cached this release held the pre-command state.
    invalidateDocCacheForDocument(RESERVE_DOCTYPE, body.value.release_name);
    return NextResponse.json({
      status: "ok",
      revision: result.revision,
      operation_key: result.operationKey ?? body.value.operation_key,
      state: result.state,
      native_refs: result.nativeRefs,
      data: result.data,
    });
  } catch (err) {
    return failure(err);
  }
}

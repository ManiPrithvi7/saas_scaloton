import { NextRequest, NextResponse } from "next/server";
import { requireAuth } from "@/lib/erpnext/api-handler";
import { fetchDoctypeMetaForSession, getERPNextClientForSession } from "@/lib/erpnext/client";
import { getCached, setCached } from "@/lib/erpnext/cache";
import {
  assertDoctypeMetaAccess,
  EMPTY_DOCTYPE_META,
} from "@/lib/erpnext/doctype-meta-access";
import { normalizeDoctypeMeta } from "@/types/erpnext-meta";

/**
 * GET /api/erpnext/doctype-meta?doctype=Material%20Request&parentDoctype=Customer
 * Returns ERPNext field definitions (v2 meta with v1 fallback).
 * Access: lookup helpers, org_admin core DocTypes, child tables on permitted parents,
 * or registry + ERPNext read permission.
 * When parentDoctype is set and meta is unavailable, returns 200 with empty fields.
 */
export async function GET(request: NextRequest) {
  const session = await requireAuth(request);
  if (!session) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const { searchParams } = new URL(request.url);
  const parentDoctype = searchParams.get("parentDoctype");
  const guarded = await assertDoctypeMetaAccess(session, searchParams.get("doctype"), parentDoctype);
  if (!guarded.ok) {
    if (parentDoctype?.trim()) {
      return NextResponse.json(EMPTY_DOCTYPE_META);
    }
    return NextResponse.json({ error: guarded.error }, { status: guarded.status });
  }

  const cacheKey = `meta-v2:${guarded.doctype}`;
  const cached = getCached<unknown>(cacheKey);
  if (cached) return NextResponse.json(cached);

  try {
    const raw = await fetchDoctypeMetaForSession(session, guarded.doctype);
    const meta = normalizeDoctypeMeta(raw);
    setCached(cacheKey, meta, 24 * 60 * 60 * 1000);
    return NextResponse.json(meta);
  } catch (err) {
    if (parentDoctype?.trim()) {
      return NextResponse.json(EMPTY_DOCTYPE_META);
    }
    const client = await getERPNextClientForSession(session);
    const { status, message } = client.parseError(err);
    if (status === 403 || status === 404) {
      return NextResponse.json(EMPTY_DOCTYPE_META);
    }
    return NextResponse.json({ error: message }, { status });
  }
}

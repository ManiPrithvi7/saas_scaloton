import { NextResponse, type NextRequest } from "next/server";
import { readAuthzSid } from "@/lib/auth/authz-cookie";
import {
  getAuthzSnapshot,
  hasSnapshotVerb,
  type AuthSnapshot,
  type PermVerb,
} from "@/lib/auth/session-snapshot";
import { erpErrorResponse, requireAuth } from "@/lib/erpnext/api-handler";
import { getERPNextClientForSession, type ERPNextClientInstance } from "@/lib/erpnext/client";
import { checkDocumentAccess } from "@/lib/erpnext/doc-access";
import { assertPermittedDoctypeForSession } from "@/lib/erpnext/permitted-doctypes";
import type { Session } from "next-auth";

export type ErpGate = {
  session: Session;
  userId: string;
  orgId: string;
  /** The caller's company, resolved once — never taken from a query parameter. */
  company: string | null;
  snapshot: AuthSnapshot;
  client: ERPNextClientInstance;
  doctype: string | null;
};

/**
 * Every ERP-backed route starts here.
 *
 * It replaces the four calls each handler repeats — requireAuth,
 * assertPermittedDoctypeForSession, hasPermission, getERPNextClientForSession —
 * plus the Postgres read behind orgCompanyForSession, with one session snapshot
 * and one credential decrypt.
 *
 * The snapshot only ever *refuses* work. Nothing here tells ERPNext a user is
 * allowed to do something: the request still goes out under that user's own API
 * key and Frappe re-decides. So a stale entry costs an extra 403, never an
 * escape.
 */
export async function openErp(
  request: NextRequest,
  opts: { doctype?: string | null; verb?: PermVerb; name?: string } = {}
): Promise<ErpGate | NextResponse> {
  const session = await requireAuth(request);
  if (!session) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  // Credentials first: an unprovisioned user must read as erpnext_not_provisioned,
  // not as a permission denial for whatever doctype they asked for.
  let client: ERPNextClientInstance;
  let snapshot: AuthSnapshot;
  try {
    client = await getERPNextClientForSession(session);
    snapshot = await getAuthzSnapshot(session, readAuthzSid(request));
  } catch (err) {
    const mapped = erpErrorResponse(err);
    if (mapped) return mapped;
    throw err;
  }

  const doctype = opts.doctype ?? null;
  if (!doctype) {
    return { session, userId: snapshot.userId, orgId: snapshot.orgId, company: snapshot.company, snapshot, client, doctype };
  }

  const permitted = await assertPermittedDoctypeForSession(session, doctype);
  if (!permitted.ok) {
    return NextResponse.json({ error: permitted.error }, { status: permitted.status });
  }

  const verb = opts.verb ?? "read";
  if (!(await hasSnapshotVerb(session, doctype, verb, client))) {
    return NextResponse.json({ error: `No ${verb} permission for ${doctype}` }, { status: 403 });
  }

  if (opts.name) {
    const access = await checkDocumentAccess(client, {
      doctype,
      name: opts.name,
      perm: verb,
      company: snapshot.company,
    });
    if (!access.ok) {
      return NextResponse.json({ error: access.error }, { status: access.status });
    }
  }

  return { session, userId: snapshot.userId, orgId: snapshot.orgId, company: snapshot.company, snapshot, client, doctype };
}

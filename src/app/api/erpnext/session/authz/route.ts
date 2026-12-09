import { NextRequest, NextResponse } from "next/server";
import { AUTHZ_COOKIE, authzCookieOptions, readAuthzSid } from "@/lib/auth/authz-cookie";
import { getAuthzSnapshot, invalidateSnapshotForUser } from "@/lib/auth/session-snapshot";
import { requireAuth } from "@/lib/erpnext/api-handler";
import { orgIdFromSession } from "@/lib/settings/org-context";

/**
 * POST /api/erpnext/session/authz
 *
 * The manual escape hatch for a session snapshot: drop this caller's entry and
 * build a fresh one. Needed because a role granted directly in ERPNext changes
 * what that person may query, and nothing on this side observes the edit.
 *
 * Scoped to the caller on purpose. Permission changes in ERPNext are per user, so
 * one person's rebuild cannot be another person's cold start.
 */
export async function POST(request: NextRequest) {
  const session = await requireAuth(request);
  const userId = session?.user?.id ?? session?.user?.email;
  if (!session || !userId) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const orgId = orgIdFromSession(session) ?? "org_default";
  invalidateSnapshotForUser(orgId, userId);

  const sid = readAuthzSid(request) ?? crypto.randomUUID();
  const snapshot = await getAuthzSnapshot(session, sid);

  const response = NextResponse.json({
    ok: true,
    orgRole: snapshot.orgRole,
    company: snapshot.company,
    expiresAt: new Date(snapshot.expiresAt).toISOString(),
  });
  response.cookies.set(AUTHZ_COOKIE, sid, authzCookieOptions());
  return response;
}

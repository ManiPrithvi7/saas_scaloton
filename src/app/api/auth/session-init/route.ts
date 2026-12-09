import { randomUUID } from "node:crypto";
import { NextRequest, NextResponse } from "next/server";
import { getAppSession } from "@/lib/auth";
import { AUTHZ_COOKIE, authzCookieOptions } from "@/lib/auth/authz-cookie";
import { getAuthzSnapshot, invalidateSnapshotForUser } from "@/lib/auth/session-snapshot";
import { orgIdFromSession } from "@/lib/settings/org-context";

/**
 * POST /api/auth/session-init
 *
 * Called once between a successful signIn() and the redirect to the dashboard.
 * NextAuth's `jwt` callback runs at that moment too but has no response to attach
 * a cookie to, so this is the seam where the session's authorization snapshot is
 * issued.
 *
 * Deliberately no ERPNext call: a user who is not provisioned gets a legible 403
 * from their first module query, not a failed sign-in. Nothing secret is returned
 * or stored — the cookie carries an opaque id and the snapshot holds only
 * company, role and verb answers.
 */
export async function POST(request: NextRequest) {
  const session = await getAppSession(request);
  const userId = session?.user?.id;
  if (!session || !userId) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const orgId = orgIdFromSession(session) ?? "org_default";
  // A login means the world may have changed while they were out, so the previous
  // entry is dropped rather than reused within its TTL.
  invalidateSnapshotForUser(orgId, userId);

  const sid = randomUUID();
  const snapshot = await getAuthzSnapshot(session, sid);

  const response = NextResponse.json({
    ok: true,
    orgRole: snapshot.orgRole,
    company: snapshot.company,
  });
  response.cookies.set(AUTHZ_COOKIE, sid, authzCookieOptions());
  return response;
}

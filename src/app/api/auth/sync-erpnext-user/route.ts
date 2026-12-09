import { NextRequest, NextResponse } from "next/server";
import { getAppSession } from "@/lib/auth";
import { syncErpnextUserForFlowUser } from "@/lib/auth/erpnext-login";
import { getErpnextCredentials } from "@/lib/users/store";
import { SecretDecryptError } from "@/lib/users/crypto";
import { invalidateSnapshotForUser } from "@/lib/auth/session-snapshot";
import { orgIdFromSessionOrDefault } from "@/lib/modules/api-auth";

/**
 * POST /api/auth/sync-erpnext-user
 * Body: { email, password } — syncs ERPNext user + API keys after login.
 */
export async function POST(request: NextRequest) {
  const session = await getAppSession(request);
  if (!session?.user?.id) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  let existing: Awaited<ReturnType<typeof getErpnextCredentials>>;
  try {
    existing = await getErpnextCredentials(session.user.id);
  } catch (err) {
    if (!(err instanceof SecretDecryptError)) throw err;
    // Undecryptable means unusable, and this route is the repair path for exactly
    // that - it re-provisions with the user's own ERP password. Skipping the
    // re-sync would strand the account on a key nothing can open.
    existing = null;
  }
  if (existing) {
    return NextResponse.json({ ok: true, synced: false, message: "Already synced" });
  }

  let body: { email?: string; password?: string };
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON" }, { status: 400 });
  }

  const email = body.email ?? session.user.email;
  const password = body.password;
  if (!email || !password) {
    return NextResponse.json({ error: "Missing email or password" }, { status: 400 });
  }

  const result = await syncErpnextUserForFlowUser({
    flowUserId: session.user.id,
    email,
    name: session.user.name ?? email,
    password,
  });

  if (!result) {
    return NextResponse.json({ error: "ERPNext login failed" }, { status: 401 });
  }

  // session-init snapshots identity as soon as the user has a cookie, and the one
  // it recorded for this person was written while they had no ERP principal at
  // all. The next request has to re-read it.
  invalidateSnapshotForUser(orgIdFromSessionOrDefault(session), session.user.id);

  return NextResponse.json({
    ok: true,
    synced: true,
    erpnextUserId: result.erpnextUserId,
    roles: result.roles,
  });
}

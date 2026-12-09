import type { NextRequest } from "next/server";
import { NextResponse } from "next/server";
import { requireAuth } from "@/lib/erpnext/api-handler";
import { isSystemManager } from "@/lib/auth/require-system-manager";
import { invalidateCache } from "@/lib/erpnext/cache";
import { invalidateSnapshotsForOrg } from "@/lib/auth/session-snapshot";
import { orgIdFromSessionOrDefault } from "@/lib/modules/api-auth";

/**
 * POST /api/erpnext/modules/invalidate
 * Clears module registry cache (System Manager only).
 */
export async function POST(request: NextRequest) {
  const session = await requireAuth(request);
  if (!session) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  if (!isSystemManager(session)) {
    return NextResponse.json({ error: "System Manager role required" }, { status: 403 });
  }

  invalidateCache("modules:");
  // This org's registry is what just went stale, and every verb in a snapshot was
  // memoized under it. Other orgs rebuild their registry to the same answer, so
  // their snapshots stay put rather than taking a cold-start hit for someone
  // else's edit.
  invalidateSnapshotsForOrg(orgIdFromSessionOrDefault(session));
  return NextResponse.json({ success: true });
}

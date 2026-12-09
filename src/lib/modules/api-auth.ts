import type { NextRequest } from "next/server";
import { NextResponse } from "next/server";
import type { Session } from "next-auth";
import { requireAuth } from "@/lib/erpnext/api-handler";
import { orgIdFromSession } from "@/lib/settings/org-context";

export async function requireSession(request: NextRequest): Promise<Session | NextResponse> {
  const session = await requireAuth(request);
  if (!session) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const orgId = orgIdFromSession(session);
  if (!orgId) {
    return NextResponse.json({ error: "Session refresh required" }, { status: 401 });
  }
  return session;
}

export function orgIdFromSessionOrDefault(session: Session): string {
  return orgIdFromSession(session) ?? "org_default";
}

/** @deprecated use orgIdFromSession */
export function tenantIdFromSession(session: Session): string {
  return orgIdFromSessionOrDefault(session);
}

export function requireOrgContext(session: Session): NextResponse | null {
  if (!orgIdFromSession(session)) {
    return NextResponse.json({ error: "Session refresh required" }, { status: 401 });
  }
  return null;
}

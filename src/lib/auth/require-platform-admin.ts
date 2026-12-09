import type { Session } from "next-auth";
import { NextResponse } from "next/server";
import { isPlatformAdmin } from "@/lib/auth/platform-admin";

export { isPlatformAdmin } from "@/lib/auth/platform-admin";

/**
 * Guards operations that only the internal Platform Admin identity may perform:
 * publishing or unpublishing custom DocTypes/Workflows. Tenant `org_admin` accounts
 * never satisfy this gate, even if a legacy ERPNext role still says `System Manager`.
 */
export function requirePlatformAdminResponse(
  session: Session,
  message = "Platform Admin required"
): NextResponse | null {
  if (isPlatformAdmin(session)) return null;
  return NextResponse.json({ error: message }, { status: 403 });
}

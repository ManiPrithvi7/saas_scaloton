import { NextRequest, NextResponse } from "next/server";
import { erpErrorResponse, requireAuth } from "@/lib/erpnext/api-handler";
import { guardDoctypeForSession } from "@/lib/erpnext/guard-doctype";
import { getPermissions } from "@/lib/auth/permissions";

export async function GET(request: NextRequest) {
  const session = await requireAuth(request);
  if (!session) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const guarded = await guardDoctypeForSession(request.nextUrl.searchParams.get("doctype"), session);
  if (guarded instanceof NextResponse) return guarded;

  try {
    const userId = session.user.id ?? session.user.email ?? "anonymous";
    const perms = await getPermissions(userId, guarded.doctype);
    return NextResponse.json(perms);
  } catch (err) {
    const mapped = erpErrorResponse(err);
    if (mapped) return mapped;
    throw err;
  }
}

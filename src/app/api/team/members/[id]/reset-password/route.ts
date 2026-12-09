import type { NextRequest } from "next/server";
import { NextResponse } from "next/server";
import { isPostgresStoreEnabled } from "@/lib/users/db";
import { orgIdFromSessionOrDefault, requireSession } from "@/lib/modules/api-auth";
import {
  getTeamMemberForSession,
  requireCanEditMember,
  requireTeamAdminOrManager,
} from "@/lib/team/api-auth";
import { getTeamMemberById, resetMemberPassword } from "@/lib/team/members";

type RouteParams = { params: Promise<{ id: string }> };

function loginUrlFromRequest(request: NextRequest): string {
  const origin = request.headers.get("origin") ?? request.nextUrl.origin;
  return `${origin}/`;
}

export async function POST(request: NextRequest, { params }: RouteParams) {
  const session = await requireSession(request);
  if (session instanceof NextResponse) return session;

  const { id } = await params;
  const actor = await getTeamMemberForSession(session);
  const forbidden = requireTeamAdminOrManager(session, actor);
  if (forbidden) return forbidden;

  if (!isPostgresStoreEnabled()) {
    return NextResponse.json({ error: "DATABASE_URL required" }, { status: 503 });
  }

  const orgId = orgIdFromSessionOrDefault(session);
  const target = await getTeamMemberById(id, orgId);
  if (!target) return NextResponse.json({ error: "Not found" }, { status: 404 });

  const editForbidden = requireCanEditMember(actor, target, session);
  if (editForbidden) return editForbidden;

  const result = await resetMemberPassword({
    id,
    orgId,
    loginUrl: loginUrlFromRequest(request),
  });
  if (!result) return NextResponse.json({ error: "Reset failed" }, { status: 400 });

  return NextResponse.json({ ok: true, userId: result.userId });
}

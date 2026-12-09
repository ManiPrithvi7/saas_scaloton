import type { NextRequest } from "next/server";
import { NextResponse } from "next/server";
import { isPostgresStoreEnabled } from "@/lib/users/db";
import { orgIdFromSessionOrDefault, requireSession } from "@/lib/modules/api-auth";
import {
  getTeamMemberForSession,
  requireTeamAdminOrManager,
} from "@/lib/team/api-auth";
import {
  inviteMember,
  listTeamMembers,
  validateInviteInput,
} from "@/lib/team/members";

function loginUrlFromRequest(request: NextRequest): string {
  const origin = request.headers.get("origin") ?? request.nextUrl.origin;
  return `${origin}/`;
}

export async function GET(request: NextRequest) {
  const session = await requireSession(request);
  if (session instanceof NextResponse) return session;

  if (!isPostgresStoreEnabled()) {
    return NextResponse.json({ members: [] });
  }

  const actor = await getTeamMemberForSession(session);
  const forbidden = requireTeamAdminOrManager(session, actor);
  if (forbidden) return forbidden;

  const orgId = orgIdFromSessionOrDefault(session);
  const members = await listTeamMembers(orgId);
  return NextResponse.json({ members });
}

export async function POST(request: NextRequest) {
  const session = await requireSession(request);
  if (session instanceof NextResponse) return session;

  const actor = await getTeamMemberForSession(session);
  const forbidden = requireTeamAdminOrManager(session, actor);
  if (forbidden) return forbidden;

  if (!isPostgresStoreEnabled()) {
    return NextResponse.json({ error: "DATABASE_URL required" }, { status: 503 });
  }

  if (!session.user?.id) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const body = (await request.json()) as {
    email?: string;
    name?: string;
    role?: string;
    moduleAccess?: unknown;
  };

  try {
    const input = validateInviteInput(body);
    const orgId = orgIdFromSessionOrDefault(session);
    const result = await inviteMember({
      orgId,
      email: input.email,
      name: input.name,
      role: input.role,
      moduleAccess: input.moduleAccess,
      invitedBy: session.user.id,
      loginUrl: loginUrlFromRequest(request),
    });
    return NextResponse.json(result, { status: 201 });
  } catch (err) {
    const message = err instanceof Error ? err.message : "Invite failed";
    return NextResponse.json({ error: message }, { status: 400 });
  }
}

import type { NextRequest } from "next/server";
import { NextResponse } from "next/server";
import { isPostgresStoreEnabled } from "@/lib/users/db";
import { orgIdFromSessionOrDefault, requireSession } from "@/lib/modules/api-auth";
import {
  getTeamMemberForSession,
  requireCanEditMember,
  requireTeamAdminOrManager,
} from "@/lib/team/api-auth";
import {
  deactivateTeamMember,
  getTeamMemberById,
  updateTeamMember,
} from "@/lib/team/members";
import { isOrgRole, normalizeOrgRole, type OrgRole } from "@/lib/team/roles";
import { parseModuleAccess } from "@/lib/team/module-access";
import { invalidateSnapshotForUser } from "@/lib/auth/session-snapshot";
import { orgCompanyForSession } from "@/lib/erpnext/org-scope";
import { offboardCompanyUser } from "@/lib/team/offboarding";

type RouteParams = { params: Promise<{ id: string }> };

export async function GET(request: NextRequest, { params }: RouteParams) {
  const session = await requireSession(request);
  if (session instanceof NextResponse) return session;

  const { id } = await params;
  const actor = await getTeamMemberForSession(session);
  const forbidden = requireTeamAdminOrManager(session, actor);
  if (forbidden) return forbidden;

  if (!isPostgresStoreEnabled()) {
    return NextResponse.json({ error: "Not available" }, { status: 503 });
  }

  const orgId = orgIdFromSessionOrDefault(session);
  const member = await getTeamMemberById(id, orgId);
  if (!member) return NextResponse.json({ error: "Not found" }, { status: 404 });
  return NextResponse.json(member);
}

export async function PATCH(request: NextRequest, { params }: RouteParams) {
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

  const body = (await request.json()) as {
    role?: string;
    status?: string;
    moduleAccess?: unknown;
  };

  const actorRole = normalizeOrgRole(actor?.role ?? "org_admin") ?? "org_admin";
  if (body.role) {
    const nextRole = normalizeOrgRole(body.role);
    if (!nextRole || !isOrgRole(nextRole)) {
      return NextResponse.json({ error: "Invalid role" }, { status: 400 });
    }
  }

  try {
    const updated = await updateTeamMember(
      id,
      orgId,
      {
        role: body.role ? (normalizeOrgRole(body.role) as OrgRole) : undefined,
        status: body.status,
        moduleAccess: body.moduleAccess !== undefined ? parseModuleAccess(body.moduleAccess) : undefined,
      },
      actorRole
    );
    // Role, status and moduleAccess each change what this member may query, and a
    // snapshot outliving the edit is the one thing the cache must not do.
    invalidateSnapshotForUser(orgId, target.userId);
    return NextResponse.json(updated);
  } catch (err) {
    const message = err instanceof Error ? err.message : "Update failed";
    return NextResponse.json({ error: message }, { status: 400 });
  }
}

export async function DELETE(request: NextRequest, { params }: RouteParams) {
  const session = await requireSession(request);
  if (session instanceof NextResponse) return session;

  const { id } = await params;
  const actor = await getTeamMemberForSession(session);
  const forbidden = requireTeamAdminOrManager(session, actor);
  if (forbidden) return forbidden;

  const orgId = orgIdFromSessionOrDefault(session);
  const target = await getTeamMemberById(id, orgId);
  if (!target) return NextResponse.json({ error: "Not found" }, { status: 404 });

  const editForbidden = requireCanEditMember(actor, target, session);
  if (editForbidden) return editForbidden;

  // ADR-0001 D8: revoke reserve authority and the Company User Permission before
  // the local membership and snapshot disappear. Each ERP step is best-effort so an
  // ERP outage cannot leave a removed member with local access.
  const offboard = await offboardCompanyUser({
    session,
    orgId,
    userId: target.userId,
    erpUser: target.erpnextUserId,
    company: await orgCompanyForSession(session),
  });

  invalidateSnapshotForUser(orgId, target.userId);

  const ok = await deactivateTeamMember(id, orgId);
  if (!ok) return NextResponse.json({ error: "Not found" }, { status: 404 });
  return NextResponse.json({ ok: true, offboard });
}

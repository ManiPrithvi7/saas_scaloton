import type { NextRequest } from "next/server";
import { NextResponse } from "next/server";
import { isPostgresStoreEnabled } from "@/lib/users/db";
import {
  deleteCustomModule,
  getCustomModule,
  updateCustomModule,
} from "@/lib/modules/custom-modules";
import { orgIdFromSessionOrDefault, requireSession } from "@/lib/modules/api-auth";
import { getOrgMemberForSession, requireOrgAdminResponse } from "@/lib/settings/access";
import { orgIdFromSession } from "@/lib/settings/org-context";

type RouteParams = { params: Promise<{ id: string }> };

export async function GET(request: NextRequest, { params }: RouteParams) {
  const session = await requireSession(request);
  if (session instanceof NextResponse) return session;

  if (!isPostgresStoreEnabled()) {
    return NextResponse.json({ error: "Not found" }, { status: 404 });
  }

  const { id } = await params;
  const orgId = orgIdFromSessionOrDefault(session);
  const module = await getCustomModule(id, orgId);
  if (!module) return NextResponse.json({ error: "Not found" }, { status: 404 });
  return NextResponse.json(module);
}

export async function PATCH(request: NextRequest, { params }: RouteParams) {
  const session = await requireSession(request);
  if (session instanceof NextResponse) return session;

  const orgId = orgIdFromSession(session) ?? orgIdFromSessionOrDefault(session);
  const actor = await getOrgMemberForSession(session);
  const forbidden = requireOrgAdminResponse(actor, orgId);
  if (forbidden) return forbidden;

  if (!isPostgresStoreEnabled()) {
    return NextResponse.json({ error: "DATABASE_URL required" }, { status: 503 });
  }

  const { id } = await params;
  const body = (await request.json()) as Record<string, unknown>;

  const updated = await updateCustomModule(id, orgId, {
    ...(typeof body.name === "string" ? { name: body.name } : {}),
    ...(typeof body.slug === "string" ? { slug: body.slug } : {}),
    ...(body.description === null || typeof body.description === "string"
      ? { description: body.description as string | null }
      : {}),
    ...(body.icon === null || typeof body.icon === "string"
      ? { icon: body.icon as string | null }
      : {}),
    ...(body.color === null || typeof body.color === "string"
      ? { color: body.color as string | null }
      : {}),
    ...(typeof body.order === "number" ? { order: body.order } : {}),
    ...(typeof body.isActive === "boolean" ? { isActive: body.isActive } : {}),
  });

  if (!updated) return NextResponse.json({ error: "Not found" }, { status: 404 });
  return NextResponse.json(updated);
}

export async function DELETE(request: NextRequest, { params }: RouteParams) {
  const session = await requireSession(request);
  if (session instanceof NextResponse) return session;

  const orgId = orgIdFromSession(session) ?? orgIdFromSessionOrDefault(session);
  const actor = await getOrgMemberForSession(session);
  const forbidden = requireOrgAdminResponse(actor, orgId);
  if (forbidden) return forbidden;

  if (!isPostgresStoreEnabled()) {
    return NextResponse.json({ error: "DATABASE_URL required" }, { status: 503 });
  }

  const { id } = await params;
  const ok = await deleteCustomModule(id, orgId);
  if (!ok) return NextResponse.json({ error: "Not found" }, { status: 404 });
  return NextResponse.json({ success: true });
}

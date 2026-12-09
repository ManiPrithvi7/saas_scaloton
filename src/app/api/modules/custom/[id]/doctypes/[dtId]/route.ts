import type { NextRequest } from "next/server";
import { NextResponse } from "next/server";
import { isPostgresStoreEnabled } from "@/lib/users/db";
import {
  deleteCustomDocType,
  getCustomModule,
  updateCustomDocType,
} from "@/lib/modules/custom-modules";
import { orgIdFromSessionOrDefault, requireSession } from "@/lib/modules/api-auth";
import { getOrgMemberForSession, requireOrgAdminResponse } from "@/lib/settings/access";
import { orgIdFromSession } from "@/lib/settings/org-context";
import { parseFieldSchema, restoreServerOwnedFields } from "@/types/custom-module";

type RouteParams = { params: Promise<{ id: string; dtId: string }> };

export async function GET(request: NextRequest, { params }: RouteParams) {
  const session = await requireSession(request);
  if (session instanceof NextResponse) return session;

  if (!isPostgresStoreEnabled()) {
    return NextResponse.json({ error: "Not found" }, { status: 404 });
  }

  const { id, dtId } = await params;
  const orgId = orgIdFromSessionOrDefault(session);
  const module = await getCustomModule(id, orgId);
  if (!module) return NextResponse.json({ error: "Not found" }, { status: 404 });

  const doctype = module.doctypes.find((d) => d.id === dtId);
  if (!doctype) return NextResponse.json({ error: "Not found" }, { status: 404 });
  return NextResponse.json(doctype);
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

  const { id, dtId } = await params;
  const module = await getCustomModule(id, orgId);
  if (!module) return NextResponse.json({ error: "Not found" }, { status: 404 });

  const stored = module.doctypes.find((d) => d.id === dtId);
  if (!stored) return NextResponse.json({ error: "Not found" }, { status: 404 });

  const body = (await request.json()) as Record<string, unknown>;
  const updated = await updateCustomDocType(dtId, module.id, {
    ...(typeof body.name === "string" ? { name: body.name } : {}),
    ...(typeof body.slug === "string" ? { slug: body.slug } : {}),
    ...(body.description === null || typeof body.description === "string"
      ? { description: body.description as string | null }
      : {}),
    ...(typeof body.isActive === "boolean" ? { isActive: body.isActive } : {}),
    ...(typeof body.isSubmittable === "boolean" ? { isSubmittable: body.isSubmittable } : {}),
    ...(body.fieldSchema !== undefined
      ? {
          fieldSchema: restoreServerOwnedFields(
            parseFieldSchema(body.fieldSchema),
            stored.fieldSchema
          ),
        }
      : {}),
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

  const { id, dtId } = await params;
  const module = await getCustomModule(id, orgId);
  if (!module) return NextResponse.json({ error: "Not found" }, { status: 404 });

  const ok = await deleteCustomDocType(dtId, module.id);
  if (!ok) return NextResponse.json({ error: "Not found" }, { status: 404 });
  return NextResponse.json({ success: true });
}

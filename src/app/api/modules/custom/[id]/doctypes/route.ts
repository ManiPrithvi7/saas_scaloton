import type { NextRequest } from "next/server";
import { NextResponse } from "next/server";
import { isPostgresStoreEnabled } from "@/lib/users/db";
import { createCustomDocType, getCustomModule } from "@/lib/modules/custom-modules";
import { orgIdFromSessionOrDefault, requireSession } from "@/lib/modules/api-auth";
import { getOrgMemberForSession, requireOrgAdminResponse } from "@/lib/settings/access";
import { orgIdFromSession } from "@/lib/settings/org-context";
import { parseFieldSchema, restoreServerOwnedFields } from "@/types/custom-module";
import { doctypeToSlug } from "@/lib/erpnext/slugs";

type RouteParams = { params: Promise<{ id: string }> };

export async function GET(request: NextRequest, { params }: RouteParams) {
  const session = await requireSession(request);
  if (session instanceof NextResponse) return session;

  if (!isPostgresStoreEnabled()) {
    return NextResponse.json({ doctypes: [] });
  }

  const { id } = await params;
  const orgId = orgIdFromSessionOrDefault(session);
  const module = await getCustomModule(id, orgId);
  if (!module) return NextResponse.json({ error: "Not found" }, { status: 404 });
  return NextResponse.json({ doctypes: module.doctypes });
}

export async function POST(request: NextRequest, { params }: RouteParams) {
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
  const module = await getCustomModule(id, orgId);
  if (!module) return NextResponse.json({ error: "Not found" }, { status: 404 });

  const body = (await request.json()) as {
    name?: string;
    slug?: string;
    description?: string;
    isSubmittable?: boolean;
    fieldSchema?: unknown;
  };

  if (!body.name?.trim()) {
    return NextResponse.json({ error: "name is required" }, { status: 400 });
  }

  try {
    const doctype = await createCustomDocType({
      moduleId: module.id,
      name: body.name,
      slug: body.slug?.trim() || doctypeToSlug(body.name),
      description: body.description,
      isSubmittable: body.isSubmittable,
      fieldSchema: restoreServerOwnedFields(parseFieldSchema(body.fieldSchema), []),
    });
    return NextResponse.json(doctype, { status: 201 });
  } catch (err) {
    const message = err instanceof Error ? err.message : "Failed to create DocType";
    return NextResponse.json({ error: message }, { status: 400 });
  }
}

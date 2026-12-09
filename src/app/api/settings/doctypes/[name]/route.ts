import type { NextRequest } from "next/server";
import { NextResponse } from "next/server";
import { assertDoctypeMetaAccess } from "@/lib/erpnext/doctype-meta-access";
import { isPostgresStoreEnabled } from "@/lib/users/db";
import {
  deleteDocTypeConfig,
  getDocTypeConfig,
  upsertDocTypeConfig,
} from "@/lib/settings/doctype-config";
import { orgIdFromSessionOrDefault, requireSession } from "@/lib/modules/api-auth";
import { getOrgMemberForSession, requireOrgAdminResponse } from "@/lib/settings/access";
import { orgIdFromSession } from "@/lib/settings/org-context";

type RouteParams = { params: Promise<{ name: string }> };

export async function GET(request: NextRequest, { params }: RouteParams) {
  const session = await requireSession(request);
  if (session instanceof NextResponse) return session;

  const orgId = orgIdFromSession(session) ?? orgIdFromSessionOrDefault(session);
  const actor = await getOrgMemberForSession(session);
  const forbidden = requireOrgAdminResponse(actor, orgId);
  if (forbidden) return forbidden;

  if (!isPostgresStoreEnabled()) {
    return NextResponse.json({ error: "Not available" }, { status: 503 });
  }

  const { name } = await params;
  const doctypeName = decodeURIComponent(name);
  const config = await getDocTypeConfig(orgId, doctypeName);
  if (!config) {
    return NextResponse.json({
      doctypeName,
      listFields: null,
      hiddenFields: null,
      sectionOrder: null,
      defaultValues: null,
    });
  }
  return NextResponse.json(config);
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

  const { name } = await params;
  const body = (await request.json()) as {
    listFields?: unknown;
    hiddenFields?: unknown;
    sectionOrder?: unknown;
    defaultValues?: unknown;
  };

  const doctypeName = decodeURIComponent(name);
  // The settings tree reaches every entity, so a row may only be written for a
  // DocType this session is actually allowed to read.
  const guard = await assertDoctypeMetaAccess(session, doctypeName);
  if (!guard.ok) {
    return NextResponse.json({ error: guard.error }, { status: guard.status });
  }

  try {
    const config = await upsertDocTypeConfig(orgId, guard.doctype, body);
    return NextResponse.json(config);
  } catch (err) {
    const message = err instanceof Error ? err.message : "Update failed";
    return NextResponse.json({ error: message }, { status: 400 });
  }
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

  const { name } = await params;
  const ok = await deleteDocTypeConfig(orgId, decodeURIComponent(name));
  if (!ok) return NextResponse.json({ error: "Not found" }, { status: 404 });
  return NextResponse.json({ ok: true });
}

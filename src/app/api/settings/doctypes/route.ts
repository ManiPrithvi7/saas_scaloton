import type { NextRequest } from "next/server";
import { NextResponse } from "next/server";
import { isPostgresStoreEnabled } from "@/lib/users/db";
import {
  deleteDocTypeConfig,
  getDocTypeConfig,
  listDocTypeConfigs,
  upsertDocTypeConfig,
} from "@/lib/settings/doctype-config";
import { orgIdFromSessionOrDefault, requireSession } from "@/lib/modules/api-auth";
import { getOrgMemberForSession, requireOrgAdminResponse } from "@/lib/settings/access";
import { orgIdFromSession } from "@/lib/settings/org-context";

export async function GET(request: NextRequest) {
  const session = await requireSession(request);
  if (session instanceof NextResponse) return session;

  const orgId = orgIdFromSession(session) ?? orgIdFromSessionOrDefault(session);
  const actor = await getOrgMemberForSession(session);
  const forbidden = requireOrgAdminResponse(actor, orgId);
  if (forbidden) return forbidden;

  if (!isPostgresStoreEnabled()) {
    return NextResponse.json({ configs: [] });
  }

  const configs = await listDocTypeConfigs(orgId);
  return NextResponse.json({ configs });
}

export async function POST(request: NextRequest) {
  const session = await requireSession(request);
  if (session instanceof NextResponse) return session;

  const orgId = orgIdFromSession(session) ?? orgIdFromSessionOrDefault(session);
  const actor = await getOrgMemberForSession(session);
  const forbidden = requireOrgAdminResponse(actor, orgId);
  if (forbidden) return forbidden;

  if (!isPostgresStoreEnabled()) {
    return NextResponse.json({ error: "DATABASE_URL required" }, { status: 503 });
  }

  const body = (await request.json()) as {
    doctypeName?: string;
    listFields?: unknown;
    hiddenFields?: unknown;
    sectionOrder?: unknown;
    defaultValues?: unknown;
  };

  if (!body.doctypeName?.trim()) {
    return NextResponse.json({ error: "doctypeName is required" }, { status: 400 });
  }

  try {
    const config = await upsertDocTypeConfig(orgId, body.doctypeName.trim(), {
      listFields: body.listFields,
      hiddenFields: body.hiddenFields,
      sectionOrder: body.sectionOrder,
      defaultValues: body.defaultValues,
    });
    return NextResponse.json(config);
  } catch (err) {
    const message = err instanceof Error ? err.message : "Update failed";
    return NextResponse.json({ error: message }, { status: 400 });
  }
}

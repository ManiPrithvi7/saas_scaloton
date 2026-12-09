import type { NextRequest } from "next/server";
import { NextResponse } from "next/server";
import { isPostgresStoreEnabled } from "@/lib/users/db";
import { listModuleSettingsRows, upsertModuleConfig } from "@/lib/modules/module-config";
import { requireSession, orgIdFromSessionOrDefault } from "@/lib/modules/api-auth";
import { getOrgMemberForSession, requireOrgAdminResponse } from "@/lib/settings/access";
import { orgIdFromSession } from "@/lib/settings/org-context";

export async function GET(request: NextRequest) {
  const session = await requireSession(request);
  if (session instanceof NextResponse) return session;

  const actor = await getOrgMemberForSession(session);
  const orgId = orgIdFromSession(session) ?? orgIdFromSessionOrDefault(session);
  const forbidden = requireOrgAdminResponse(actor, orgId);
  if (forbidden) return forbidden;

  if (!isPostgresStoreEnabled()) {
    return NextResponse.json({ modules: [] });
  }

  const modules = await listModuleSettingsRows(orgId);
  return NextResponse.json({ modules });
}

export async function PATCH(request: NextRequest) {
  const session = await requireSession(request);
  if (session instanceof NextResponse) return session;

  const actor = await getOrgMemberForSession(session);
  const orgId = orgIdFromSession(session) ?? orgIdFromSessionOrDefault(session);
  const forbidden = requireOrgAdminResponse(actor, orgId);
  if (forbidden) return forbidden;

  if (!isPostgresStoreEnabled()) {
    return NextResponse.json({ error: "DATABASE_URL required" }, { status: 503 });
  }

  const body = (await request.json()) as {
    slug?: string;
    label?: string | null;
    subtitle?: string | null;
    isVisible?: boolean;
    order?: number;
    icon?: string | null;
    color?: string | null;
    defaultListFields?: unknown;
    hiddenFormFields?: unknown;
  };

  if (!body.slug?.trim()) {
    return NextResponse.json({ error: "slug is required" }, { status: 400 });
  }

  try {
    const config = await upsertModuleConfig(orgId, body.slug.trim(), {
      label: body.label,
      subtitle: body.subtitle,
      isVisible: body.isVisible,
      order: body.order,
      icon: body.icon,
      color: body.color,
      defaultListFields: body.defaultListFields,
      hiddenFormFields: body.hiddenFormFields,
    });
    return NextResponse.json(config);
  } catch (err) {
    const message = err instanceof Error ? err.message : "Update failed";
    return NextResponse.json({ error: message }, { status: 400 });
  }
}

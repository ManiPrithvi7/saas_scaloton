import type { NextRequest } from "next/server";
import { NextResponse } from "next/server";
import { isPostgresStoreEnabled } from "@/lib/users/db";
import {
  createCustomModule,
  listCustomModules,
  slugifyModuleName,
} from "@/lib/modules/custom-modules";
import { orgIdFromSessionOrDefault, requireSession } from "@/lib/modules/api-auth";
import { getOrgMemberForSession, requireOrgAdminResponse } from "@/lib/settings/access";
import { orgIdFromSession } from "@/lib/settings/org-context";

export async function GET(request: NextRequest) {
  const session = await requireSession(request);
  if (session instanceof NextResponse) return session;

  if (!isPostgresStoreEnabled()) {
    return NextResponse.json({ modules: [] });
  }

  const orgId = orgIdFromSessionOrDefault(session);
  const modules = await listCustomModules(orgId);
  return NextResponse.json({ modules });
}

export async function POST(request: NextRequest) {
  const session = await requireSession(request);
  if (session instanceof NextResponse) return session;

  const orgId = orgIdFromSession(session) ?? orgIdFromSessionOrDefault(session);
  const actor = await getOrgMemberForSession(session);
  const forbidden = requireOrgAdminResponse(actor, orgId);
  if (forbidden) return forbidden;

  if (!isPostgresStoreEnabled()) {
    return NextResponse.json({ error: "DATABASE_URL required for custom modules" }, { status: 503 });
  }

  const body = (await request.json()) as {
    name?: string;
    slug?: string;
    description?: string;
    icon?: string;
    color?: string;
    order?: number;
  };

  if (!body.name?.trim()) {
    return NextResponse.json({ error: "name is required" }, { status: 400 });
  }

  try {
    const module = await createCustomModule({
      orgId,
      name: body.name,
      slug: body.slug?.trim() || slugifyModuleName(body.name),
      description: body.description,
      icon: body.icon,
      color: body.color,
      order: body.order,
      createdBy: session.user.id,
    });
    return NextResponse.json(module, { status: 201 });
  } catch (err) {
    const message = err instanceof Error ? err.message : "Failed to create module";
    return NextResponse.json({ error: message }, { status: 400 });
  }
}

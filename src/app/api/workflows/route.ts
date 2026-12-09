import type { NextRequest } from "next/server";
import { NextResponse } from "next/server";
import { isPostgresStoreEnabled } from "@/lib/users/db";
import { orgIdFromSessionOrDefault, requireSession } from "@/lib/modules/api-auth";
import { getOrgMemberForSession, requireOrgAdminResponse } from "@/lib/settings/access";
import { orgIdFromSession } from "@/lib/settings/org-context";
import { createWorkflow, listWorkflows } from "@/lib/workflow/authoring";

export async function GET(request: NextRequest) {
  const session = await requireSession(request);
  if (session instanceof NextResponse) return session;

  if (!isPostgresStoreEnabled()) return NextResponse.json({ workflows: [] });

  const workflows = await listWorkflows(orgIdFromSessionOrDefault(session));
  return NextResponse.json({ workflows });
}

export async function POST(request: NextRequest) {
  const session = await requireSession(request);
  if (session instanceof NextResponse) return session;

  const orgId = orgIdFromSession(session) ?? orgIdFromSessionOrDefault(session);
  const forbidden = requireOrgAdminResponse(await getOrgMemberForSession(session), orgId);
  if (forbidden) return forbidden;

  if (!isPostgresStoreEnabled()) {
    return NextResponse.json({ error: "DATABASE_URL required" }, { status: 503 });
  }

  const body = (await request.json()) as { name?: string; driverDoctype?: string; description?: string };
  try {
    const workflow = await createWorkflow({
      orgId,
      name: body.name ?? "",
      driverDoctype: body.driverDoctype ?? "",
      description: body.description,
    });
    return NextResponse.json(workflow, { status: 201 });
  } catch (err) {
    const message = err instanceof Error ? err.message : "Failed to create workflow";
    return NextResponse.json({ error: message }, { status: 400 });
  }
}

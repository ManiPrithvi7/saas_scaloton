import type { NextRequest } from "next/server";
import { NextResponse } from "next/server";
import { getServiceERPNextClient } from "@/lib/erpnext/client";
import { requirePlatformAdminResponse } from "@/lib/auth/require-platform-admin";
import { isPostgresStoreEnabled } from "@/lib/users/db";
import { orgIdFromSessionOrDefault, requireSession } from "@/lib/modules/api-auth";
import { orgIdFromSession } from "@/lib/settings/org-context";
import { getOrganizationById } from "@/lib/organizations/org";
import { getWorkflowBySlug, markPublished, toPublishable } from "@/lib/workflow/authoring";
import { publishWorkflow } from "@/lib/workflow/erp-publish";

type RouteParams = { params: Promise<{ slug: string }> };

export async function POST(request: NextRequest, { params }: RouteParams) {
  const session = await requireSession(request);
  if (session instanceof NextResponse) return session;

  const orgId = orgIdFromSession(session) ?? orgIdFromSessionOrDefault(session);

  // Platform operation. Tenant scope is verified below by loading the workflow
  // through orgId; tenant admins may author graphs but not publish them.
  const forbidden = requirePlatformAdminResponse(
    session,
    "Platform Admin required to publish workflows"
  );
  if (forbidden) return forbidden;

  if (!isPostgresStoreEnabled()) {
    return NextResponse.json({ error: "DATABASE_URL required" }, { status: 503 });
  }

  const org = await getOrganizationById(orgId);
  if (!org) return NextResponse.json({ error: "Organization not found" }, { status: 404 });

  const { slug } = await params;
  const workflow = await getWorkflowBySlug(orgId, slug);
  if (!workflow) return NextResponse.json({ error: "Not found" }, { status: 404 });

  const client = getServiceERPNextClient();
  try {
    const result = await publishWorkflow(client, org.slug, toPublishable(workflow));
    await markPublished(workflow.id, result.stateNames);
    return NextResponse.json({ ok: true, workflowName: `FO-${org.slug}-${workflow.slug}`, orphans: result.orphans });
  } catch (err) {
    const { status, message } = client.parseError(err);
    return NextResponse.json({ error: message }, { status });
  }
}

import type { NextRequest } from "next/server";
import { NextResponse } from "next/server";
import { getServiceERPNextClient } from "@/lib/erpnext/client";
import { requirePlatformAdminResponse } from "@/lib/auth/require-platform-admin";
import { isPostgresStoreEnabled } from "@/lib/users/db";
import { orgIdFromSessionOrDefault, requireSession } from "@/lib/modules/api-auth";
import { getOrgMemberForSession, requireOrgAdminResponse } from "@/lib/settings/access";
import { orgIdFromSession } from "@/lib/settings/org-context";
import { getOrganizationById } from "@/lib/organizations/org";
import { deleteWorkflow, getWorkflowBySlug, replaceGraph, toPublishable } from "@/lib/workflow/authoring";
import { unpublishWorkflow } from "@/lib/workflow/erp-publish";
import { invalidateCache } from "@/lib/erpnext/cache";

type RouteParams = { params: Promise<{ slug: string }> };

async function adminOrg(request: NextRequest) {
  const session = await requireSession(request);
  if (session instanceof NextResponse) return { response: session } as const;
  const orgId = orgIdFromSession(session) ?? orgIdFromSessionOrDefault(session);
  const forbidden = requireOrgAdminResponse(await getOrgMemberForSession(session), orgId);
  if (forbidden) return { response: forbidden } as const;
  return { session, orgId } as const;
}

export async function GET(request: NextRequest, { params }: RouteParams) {
  const auth = await adminOrg(request);
  if ("response" in auth) return auth.response;
  if (!isPostgresStoreEnabled()) return NextResponse.json({ error: "DATABASE_URL required" }, { status: 503 });

  const { slug } = await params;
  const workflow = await getWorkflowBySlug(auth.orgId, slug);
  if (!workflow) return NextResponse.json({ error: "Not found" }, { status: 404 });
  return NextResponse.json({ workflow });
}

export async function PATCH(request: NextRequest, { params }: RouteParams) {
  const auth = await adminOrg(request);
  if ("response" in auth) return auth.response;
  if (!isPostgresStoreEnabled()) return NextResponse.json({ error: "DATABASE_URL required" }, { status: 503 });

  const { slug } = await params;
  const body = (await request.json()) as {
    name?: string;
    description?: string | null;
    isActive?: boolean;
    driverDoctype?: string;
    stages?: unknown[];
    actions?: unknown[];
  };
  if (!Array.isArray(body.stages) || !Array.isArray(body.actions)) {
    return NextResponse.json({ error: "stages and actions are required" }, { status: 400 });
  }

  try {
    const workflow = await replaceGraph(auth.orgId, slug, {
      name: body.name,
      description: body.description,
      isActive: body.isActive,
      driverDoctype: body.driverDoctype,
      stages: body.stages as Parameters<typeof replaceGraph>[2]["stages"],
      actions: body.actions as Parameters<typeof replaceGraph>[2]["actions"],
    });
    if (!workflow) return NextResponse.json({ error: "Not found" }, { status: 404 });
    return NextResponse.json({ workflow });
  } catch (err) {
    const message = err instanceof Error ? err.message : "Failed to save workflow";
    return NextResponse.json({ error: message }, { status: 400 });
  }
}

export async function DELETE(request: NextRequest, { params }: RouteParams) {
  const auth = await adminOrg(request);
  if ("response" in auth) return auth.response;
  if (!isPostgresStoreEnabled()) return NextResponse.json({ error: "DATABASE_URL required" }, { status: 503 });

  const { slug } = await params;
  const workflow = await getWorkflowBySlug(auth.orgId, slug);
  if (!workflow) return NextResponse.json({ error: "Not found" }, { status: 404 });

  // Leaving the Frappe Workflow behind would keep enforcing a flow the admin deleted.
  let orphans: string[] = [];
  if (workflow.publishedAt) {
    const forbidden = requirePlatformAdminResponse(
      auth.session,
      "Platform Admin required to remove the published workflow"
    );
    if (forbidden) return forbidden;

    const org = await getOrganizationById(auth.orgId);
    const client = getServiceERPNextClient();
    try {
      const result = await unpublishWorkflow(client, org?.slug ?? "org", toPublishable(workflow));
      orphans = result.orphans;
    } catch (err) {
      const { message } = client.parseError(err);
      return NextResponse.json({ error: `Published workflow still in place: ${message}` }, { status: 409 });
    }
    invalidateCache(`meta:${workflow.driverDoctype}`);
  }

  await deleteWorkflow(auth.orgId, slug);
  return NextResponse.json({ ok: true, orphans });
}

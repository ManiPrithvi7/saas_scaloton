import { NextRequest, NextResponse } from "next/server";
import type { Session } from "next-auth";
import { requireAuth } from "@/lib/erpnext/api-handler";
import { getERPNextClientForSession } from "@/lib/erpnext/client";
import { guardDoctypeAndNameForSession } from "@/lib/erpnext/guard-doctype";
import { isPostgresStoreEnabled } from "@/lib/users/db";
import { orgIdFromSession } from "@/lib/settings/org-context";
import { getOrganizationById } from "@/lib/organizations/org";
import { runCapabilityGate, type GateReceipt } from "@/lib/workflow/gate";
import { actionLabels, resolveTransition, stageForState } from "@/lib/workflow/store";
import { RESERVE_PROTECTED_DOCTYPES } from "@/lib/reserves/contract";

type Transition = { action: string; state: string };

/** fieldConfig is free-form JSON written by the builder, so the list is read defensively. */
function hiddenFieldsOf(fieldConfig: unknown): string[] {
  const raw = (fieldConfig as { hiddenFields?: unknown } | null)?.hiddenFields;
  return Array.isArray(raw) ? raw.filter((f): f is string => typeof f === "string") : [];
}

/**
 * The authored graph lives in Postgres, keyed by org. Without a configured store
 * there is nothing to gate on, so ERPNext's own names pass through untouched.
 */
async function flowOrg(session: Session): Promise<{ orgId: string; orgSlug: string } | null> {
  if (!isPostgresStoreEnabled()) return null;
  const orgId = orgIdFromSession(session);
  if (!orgId) return null;
  const org = await getOrganizationById(orgId);
  return org ? { orgId, orgSlug: org.slug } : null;
}

export async function GET(request: NextRequest) {
  const session = await requireAuth(request);
  if (!session) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const guarded = await guardDoctypeAndNameForSession(
    request.nextUrl.searchParams.get("doctype"),
    request.nextUrl.searchParams.get("name"),
    session
  );
  if (guarded instanceof NextResponse) return guarded;

  try {
    const client = await getERPNextClientForSession(session);
    const doc = await client.get<Record<string, unknown>>(guarded.doctype, guarded.name);
    let transitions: Transition[] = [];
    try {
      // The method answers with the list itself, not an object keyed "transitions".
      const raw = await client.postMethodPath<unknown>("frappe.model.workflow.get_transitions", { doc });
      if (Array.isArray(raw)) transitions = raw as Transition[];
    } catch {
      /* workflow method not available for this doctype — return empty transitions */
    }
    const state = (doc.workflow_state as string | undefined) ?? null;
    const org = state ? await flowOrg(session) : null;
    const labels = org ? await actionLabels(org.orgId, org.orgSlug, guarded.doctype) : null;
    const stage = org && state ? await stageForState({ ...org, doctype: guarded.doctype, stateName: state }) : null;
    return NextResponse.json({
      workflow_state: state,
      stage: stage ? { key: stage.key, label: stage.label } : null,
      hiddenFields: hiddenFieldsOf(stage?.fieldConfig),
      transitions: transitions.map((t) => ({ ...t, label: labels?.get(t.action) ?? t.action })),
    });
  } catch (err) {
    const client = await getERPNextClientForSession(session);
    const { status, message } = client.parseError(err);
    return NextResponse.json({ error: message }, { status });
  }
}

export async function POST(request: NextRequest) {
  const session = await requireAuth(request);
  if (!session) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  let body: { doctype?: string; name?: string; action?: string };
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON" }, { status: 400 });
  }

  const guarded = await guardDoctypeAndNameForSession(body.doctype ?? null, body.name ?? null, session);
  if (guarded instanceof NextResponse) return guarded;
  if (!body.action) return NextResponse.json({ error: "Missing action" }, { status: 400 });
  if (RESERVE_PROTECTED_DOCTYPES.has(guarded.doctype)) {
    // A generic state change would move the card without moving stock, so the
    // reserve commands stay the only writer of an extension-owned row.
    return NextResponse.json(
      { error: `${guarded.doctype} changes go through the reserve actions, which move stock with the state.` },
      { status: 409 }
    );
  }

  try {
    const client = await getERPNextClientForSession(session);
    const doc = await client.get<Record<string, unknown>>(guarded.doctype, guarded.name);

    const org = await flowOrg(session);
    const resolved = org
      ? await resolveTransition({ ...org, doctype: guarded.doctype, erpActionName: body.action })
      : null;
    let receipt: GateReceipt | undefined;
    if (org && resolved) {
      const gate = await runCapabilityGate({
        client,
        org,
        doctype: guarded.doctype,
        docname: guarded.name,
        doc,
        actorUserId: session.user?.id ?? session.user?.email ?? null,
        resolved,
      });
      // Blocked before apply_workflow runs, so workflow_state cannot advance.
      if (gate.blocked) return NextResponse.json({ error: gate.error }, { status: 409 });
      receipt = gate.receipt;
    }

    const result = await client.postMethodPath<unknown>("frappe.model.workflow.apply_workflow", {
      doc,
      action: body.action,
    });
    return NextResponse.json({ ok: true, result, ...(receipt ? { capability: receipt } : {}) });
  } catch (err) {
    const client = await getERPNextClientForSession(session);
    const { status, message } = client.parseError(err);
    return NextResponse.json({ error: message }, { status });
  }
}

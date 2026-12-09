import { prisma } from "@/lib/users/db";
import { workflowActionName, workflowStateName } from "@/lib/workflow/erp-publish";

type FlowRow = Awaited<ReturnType<typeof loadFlows>>[number];

/** An authored flow can only drive one doctype, so the lookup is always by driver. */
async function loadFlows(orgId: string, doctype: string) {
  if (!orgId) return [];
  return prisma.workflow.findMany({
    where: { orgId, driverDoctype: doctype, isActive: true },
    include: { actions: true },
  });
}

/**
 * The route only ever sees ERPNext's namespaced action name, so resolve it back to
 * the authored row by rebuilding each candidate the same way the publisher did.
 * A doctype carries few flows, so this stays a small in-memory match.
 */
export type ResolvedTransition = { flow: FlowRow; action: FlowRow["actions"][number] };

export async function resolveTransition(params: {
  orgId: string;
  orgSlug: string;
  doctype: string;
  erpActionName: string;
}): Promise<ResolvedTransition | null> {
  for (const flow of await loadFlows(params.orgId, params.doctype)) {
    const action = flow.actions.find(
      (a) => workflowActionName(params.orgSlug, flow.slug, a.name) === params.erpActionName
    );
    if (action) return { flow, action };
  }
  return null;
}

/** ERP action name -> the label the admin typed, so buttons need not show the namespace. */
export async function actionLabels(orgId: string, orgSlug: string, doctype: string): Promise<Map<string, string>> {
  const map = new Map<string, string>();
  for (const flow of await loadFlows(orgId, doctype)) {
    for (const a of flow.actions) {
      map.set(workflowActionName(orgSlug, flow.slug, a.name), a.name);
    }
  }
  return map;
}

/** The authored stage a record sits in, so the form can hide the fields its owner unticked. */
export async function stageForState(params: {
  orgId: string;
  orgSlug: string;
  doctype: string;
  stateName: string;
}) {
  const flows = await prisma.workflow.findMany({
    where: { orgId: params.orgId, driverDoctype: params.doctype, isActive: true },
    include: { stages: true },
  });
  for (const flow of flows) {
    const stage = flow.stages.find(
      (s) => (s.erpStateName ?? workflowStateName(params.orgSlug, flow.slug, s.key)) === params.stateName
    );
    if (stage) return stage;
  }
  return null;
}

export type RunOutcome = { status: "succeeded" | "failed"; detail: string };

/** Scoped by workflowId because record names are user-supplied and can repeat across tenants. */
export type RunKey = { workflowId: string; docname: string; stageKey: string; capabilityKey: string };

const runWhere = ({ workflowId, docname, stageKey, capabilityKey }: RunKey) => ({
  workflowId_docname_stageKey_capabilityKey: { workflowId, docname, stageKey, capabilityKey },
});

export async function findRun(params: RunKey) {
  return prisma.capabilityRun.findUnique({ where: runWhere(params) });
}

/**
 * Only a *succeeded* run counts as the receipt: a failed attempt must stay
 * retryable, or fixing the record would never let the transition through again.
 */
export async function recordRun(params: RunKey & { orgId: string; doctype: string; actorUserId: string | null }, outcome: RunOutcome) {
  return prisma.capabilityRun.upsert({
    where: runWhere(params),
    create: { ...params, status: outcome.status, detail: outcome.detail },
    update: { status: outcome.status, detail: outcome.detail },
  });
}

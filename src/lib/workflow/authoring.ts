import { doctypeToSlug, isReservedSlug, shortHash } from "@/lib/erpnext/slugs";
import { RESERVE_PROTECTED_DOCTYPES } from "@/lib/reserves/contract";
import { prisma } from "@/lib/users/db";
import { validateWorkflowGraph, type PublishableWorkflow } from "@/lib/workflow/erp-publish";

/** The Role names a transition may be limited to. "" means any role that can read the record. */
export const TRANSITION_ROLES = [
  "",
  "All",
  "System Manager",
  "Sales Manager",
  "Purchase Manager",
  "Stock Manager",
  "Accounts Manager",
];

export type StageInput = {
  key: string;
  label: string;
  order: number;
  docStatus: number;
  allowEdit?: string | null;
  gate?: string;
  fieldConfig?: { hiddenFields?: string[] } | null;
};

export type ActionInput = {
  name: string;
  fromStageKey: string;
  toStageKey: string;
  allowedRole?: string | null;
  condition?: string | null;
  capabilityKey?: string | null;
  gate?: string;
};

export type GraphInput = {
  name?: string;
  description?: string | null;
  isActive?: boolean;
  driverDoctype?: string;
  stages: StageInput[];
  actions: ActionInput[];
};

export function workflowSlugify(name: string): string {
  const slug = doctypeToSlug(name.trim()) || "workflow";
  // /workflows/new is the create page, so a flow called "New" would be unreachable.
  return isReservedSlug(slug) ? `${slug}-${shortHash(name)}` : slug;
}

/** Shape shared by the saved graph and the one pushed to ERPNext. */
type StageLike = {
  key: string;
  label: string;
  order: number;
  docStatus: number;
  allowEdit?: string | null;
  erpStateName?: string | null;
};

type ActionLike = {
  name: string;
  fromStageKey: string;
  toStageKey: string;
  allowedRole?: string | null;
  condition?: string | null;
};

export function toPublishable(workflow: {
  slug: string;
  driverDoctype: string;
  stages: readonly StageLike[];
  actions: readonly ActionLike[];
}): PublishableWorkflow {
  return {
    slug: workflow.slug,
    driverDoctype: workflow.driverDoctype,
    stages: workflow.stages.map((s) => ({
      key: s.key,
      label: s.label,
      order: s.order,
      docStatus: s.docStatus,
      allowEdit: s.allowEdit ?? null,
      erpStateName: s.erpStateName ?? null,
    })),
    actions: workflow.actions.map((a) => ({
      name: a.name,
      fromStageKey: a.fromStageKey,
      toStageKey: a.toStageKey,
      allowedRole: a.allowedRole ?? null,
      condition: a.condition ?? null,
    })),
  };
}

/** The reserve extension publishes and moves its own workflow — a second graph would fight it. */
function assertAuthorableDriver(driverDoctype: string): void {
  if (RESERVE_PROTECTED_DOCTYPES.has(driverDoctype.trim())) {
    throw new Error(`${driverDoctype.trim()} is driven by the reserve extension, not an authored workflow`);
  }
}

export async function listWorkflows(orgId: string) {
  return prisma.workflow.findMany({
    where: { orgId },
    orderBy: { name: "asc" },
    include: { _count: { select: { stages: true, actions: true } } },
  });
}

export function getWorkflowBySlug(orgId: string, slug: string) {
  return prisma.workflow.findUnique({
    where: { orgId_slug: { orgId, slug } },
    include: { stages: { orderBy: { order: "asc" } }, actions: true },
  });
}

export async function createWorkflow(params: {
  orgId: string;
  name: string;
  driverDoctype: string;
  slug?: string;
  description?: string | null;
}) {
  const name = params.name.trim();
  if (!name) throw new Error("Give the workflow a name");
  if (!params.driverDoctype.trim()) throw new Error("Pick the record type this workflow moves");
  assertAuthorableDriver(params.driverDoctype);
  const slug = params.slug?.trim() || workflowSlugify(name);
  if (await getWorkflowBySlug(params.orgId, slug)) {
    throw new Error(`A workflow called "${name}" already exists`);
  }
  return prisma.workflow.create({
    data: {
      orgId: params.orgId,
      slug,
      name,
      description: params.description?.trim() || null,
      driverDoctype: params.driverDoctype.trim(),
    },
  });
}

/**
 * The graph is rewritten rather than patched: stage keys are referenced by
 * actions, so a partial update could leave an action pointing at a key that was
 * just renamed. Receipts key on workflowId, so they survive the rewrite.
 */
export async function replaceGraph(orgId: string, slug: string, graph: GraphInput) {
  const workflow = await getWorkflowBySlug(orgId, slug);
  if (!workflow) return null;

  const driverDoctype = graph.driverDoctype?.trim() || workflow.driverDoctype;
  assertAuthorableDriver(driverDoctype);
  const stages = graph.stages.map((s, i) => ({
    key: s.key.trim(),
    label: s.label.trim() || s.key.trim(),
    order: Number.isFinite(s.order) ? s.order : i,
    docStatus: s.docStatus,
    allowEdit: s.allowEdit?.trim() || null,
    gate: s.gate ?? "soft",
    // Prisma wants an omitted key, not null, for a nullable Json column.
    fieldConfig: s.fieldConfig ?? undefined,
  }));
  const actions = graph.actions.map((a) => ({
    name: a.name.trim(),
    fromStageKey: a.fromStageKey,
    toStageKey: a.toStageKey,
    allowedRole: a.allowedRole?.trim() || null,
    condition: a.condition?.trim() || null,
    capabilityKey: a.capabilityKey || null,
    gate: a.gate ?? "hard",
  }));

  const invalid = validateWorkflowGraph(toPublishable({ slug: workflow.slug, driverDoctype, stages, actions }));
  if (invalid) throw new Error(invalid);

  return prisma.$transaction(async (tx) => {
    await tx.workflowAction.deleteMany({ where: { workflowId: workflow.id } });
    await tx.workflowStage.deleteMany({ where: { workflowId: workflow.id } });
    await tx.workflow.update({
      where: { id: workflow.id },
      data: {
        ...(graph.name?.trim() ? { name: graph.name.trim() } : {}),
        ...(graph.description !== undefined ? { description: graph.description?.trim() || null } : {}),
        ...(graph.isActive !== undefined ? { isActive: graph.isActive } : {}),
        driverDoctype,
      },
    });
    // Actions carry an FK onto (workflowId, key), so stages have to land first.
    await tx.workflowStage.createMany({ data: stages.map((s) => ({ workflowId: workflow.id, ...s })) });
    await tx.workflowAction.createMany({ data: actions.map((a) => ({ workflowId: workflow.id, ...a })) });
    return getWorkflowBySlug(orgId, slug);
  });
}

export async function deleteWorkflow(orgId: string, slug: string) {
  const workflow = await getWorkflowBySlug(orgId, slug);
  if (!workflow) return null;
  await prisma.$transaction([
    prisma.capabilityRun.deleteMany({ where: { workflowId: workflow.id } }),
    prisma.workflow.delete({ where: { id: workflow.id } }),
  ]);
  return workflow;
}

/** Stamp the published state names back onto the stages so re-publishes stay stable. */
export async function markPublished(workflowId: string, stateNames: Record<string, string>) {
  await prisma.workflow.update({ where: { id: workflowId }, data: { publishedAt: new Date() } });
  await prisma.$transaction(
    Object.entries(stateNames).map(([key, erpStateName]) =>
      prisma.workflowStage.updateMany({ where: { workflowId, key }, data: { erpStateName } })
    )
  );
}

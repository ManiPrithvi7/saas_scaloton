import type { ERPNextClientInstance } from "@/lib/erpnext/client-factory";
import { invalidateCache } from "@/lib/erpnext/cache";
import { RESERVE_PROTECTED_DOCTYPES } from "@/lib/reserves/contract";

/**
 * The subset of an authored workflow the ERP site needs. Field visibility and
 * gating stay in Postgres; only what Frappe enforces is published.
 */
export type PublishableStage = {
  key: string;
  label: string;
  order: number;
  docStatus: number;
  allowEdit: string | null;
  erpStateName: string | null;
};

export type PublishableAction = {
  name: string;
  fromStageKey: string;
  toStageKey: string;
  allowedRole: string | null;
  condition: string | null;
};

export type PublishableWorkflow = {
  slug: string;
  driverDoctype: string;
  stages: PublishableStage[];
  actions: PublishableAction[];
};

/** Workflow State/Action Master are site-global, so every name carries the org and flow. */
export function workflowStateName(orgSlug: string, wfSlug: string, stageKey: string): string {
  return `FO-${orgSlug}-${wfSlug}-${stageKey}`;
}

export function workflowActionName(orgSlug: string, wfSlug: string, name: string): string {
  return `FO-${orgSlug}-${wfSlug}-${name.replace(/\s+/g, "_")}`;
}

export function workflowDocName(orgSlug: string, wfSlug: string): string {
  return `FO-${orgSlug}-${wfSlug}`;
}

async function ensureGlobal(client: ERPNextClientInstance, doctype: string, name: string, field: string) {
  const { data } = await client.list<{ name: string }>(doctype, {
    filters: [["name", "=", name]],
    fields: ["name"],
    limit_page_length: 1,
  });
  if (data.length > 0) return;
  await client.create(doctype, { [field]: name });
}

async function dropGlobal(client: ERPNextClientInstance, doctype: string, name: string): Promise<boolean> {
  try {
    await client.delete(doctype, name);
    return true;
  } catch {
    return false;
  }
}

/**
 * Checked before any ERP write: a graph whose action points at a missing stage
 * would otherwise delete the live Workflow and then fail to rebuild it.
 */
export function validateWorkflowGraph(graph: PublishableWorkflow): string | null {
  if (RESERVE_PROTECTED_DOCTYPES.has(graph.driverDoctype.trim())) {
    return `${graph.driverDoctype.trim()} already ships its own workflow from the reserve extension`;
  }
  if (graph.stages.length === 0) return "A workflow needs at least one stage";
  const keys = new Set(graph.stages.map((s) => s.key));
  if (keys.size !== graph.stages.length) return "Stage keys must be unique within a workflow";
  for (const action of graph.actions) {
    if (!keys.has(action.fromStageKey)) {
      return `Action "${action.name}" starts from a stage that is not in this workflow`;
    }
    if (!keys.has(action.toStageKey)) {
      return `Action "${action.name}" leads to a stage that is not in this workflow`;
    }
    if (action.fromStageKey === action.toStageKey) {
      return `Action "${action.name}" cannot lead back to its own stage`;
    }
  }
  return null;
}

/**
 * Push the authored graph to the site as Frappe's own Workflow.
 *
 * The Workflow doc is deleted and re-created rather than patched: Frappe treats
 * child rows as replaced-on-save, and a partial update would leave stale
 * transitions pointing at states we just dropped.
 *
 * `stateNames` maps stage key to the Workflow State now live on the site, so the
 * caller can persist it as erpStateName. `orphans` lists states Frappe refused to
 * delete because records still sit in them — the admin needs to hear about those
 * instead of finding site residue later.
 */
export type PublishResult = {
  stateNames: Record<string, string>;
  orphans: string[];
};

export async function publishWorkflow(
  client: ERPNextClientInstance,
  orgSlug: string,
  graph: PublishableWorkflow
): Promise<PublishResult> {
  const ordered = [...graph.stages].sort((a, b) => a.order - b.order);
  const invalid = validateWorkflowGraph(graph);
  if (invalid) throw new Error(invalid);

  const wantedStates = ordered.map((s) => s.erpStateName ?? workflowStateName(orgSlug, graph.slug, s.key));

  const wfName = workflowDocName(orgSlug, graph.slug);
  const existing = await client
    .get<{ states?: { state: string }[]; transitions?: { action: string }[] }>("Workflow", wfName)
    .catch(() => null);

  // A state can only be deleted once no transition references it, so the flow goes
  // workflow -> orphan states -> rebuilt graph.
  await dropGlobal(client, "Workflow", wfName);

  const obsoleteStates = (existing?.states ?? [])
    .map((s) => s.state)
    .filter((s) => s && !wantedStates.includes(s));
  const obsoleteActions = (existing?.transitions ?? [])
    .map((t) => t.action)
    .filter((a) => a && !graph.actions.some((x) => workflowActionName(orgSlug, graph.slug, x.name) === a));

  const stateByName = new Map<string, string>();
  for (const stage of ordered) {
    const name = stage.erpStateName ?? workflowStateName(orgSlug, graph.slug, stage.key);
    stateByName.set(stage.key, name);
    await ensureGlobal(client, "Workflow State", name, "workflow_state_name");
  }
  for (const action of graph.actions) {
    await ensureGlobal(client, "Workflow Action Master", workflowActionName(orgSlug, graph.slug, action.name), "workflow_action_name");
  }

  const orphans: string[] = [];
  for (const name of obsoleteStates) {
    if (!(await dropGlobal(client, "Workflow State", name))) orphans.push(name);
  }
  for (const name of obsoleteActions) await dropGlobal(client, "Workflow Action Master", name);

  await client.create("Workflow", {
    workflow_name: wfName,
    document_type: graph.driverDoctype,
    is_active: 1,
    override_status: 0,
    states: ordered.map((stage) => ({
      state: stateByName.get(stage.key),
      doc_status: String(stage.docStatus),
      // Measured on the live v16.9.1 site: Workflow Document State.allow_edit is a
      // required Link to Role, so a stage nobody named still has to answer with one.
      // The published custom DocTypes only carry a System Manager grant (see B6), so
      // that is the role that can actually edit.
      allow_edit: stage.allowEdit?.trim() || "System Manager",
    })),
    transitions: graph.actions.map((action) => ({
      state: stateByName.get(action.fromStageKey),
      action: workflowActionName(orgSlug, graph.slug, action.name),
      next_state: stateByName.get(action.toStageKey),
      // Workflow Transition.allowed is a required Link to Role too. An author who
      // left it open means "anyone who can read the record", which is exactly what
      // Frappe's built-in "All" role holds.
      allowed: action.allowedRole?.trim() || "All",
      ...(action.condition ? { condition: action.condition } : {}),
    })),
  });

  invalidateCache(`meta:${graph.driverDoctype}`);

  return {
    stateNames: Object.fromEntries(ordered.map((s) => [s.key, stateByName.get(s.key) ?? ""])),
    orphans,
  };
}

/** Remove every site-side trace of a flow. Postgres cascades from Workflow. */
export async function unpublishWorkflow(
  client: ERPNextClientInstance,
  orgSlug: string,
  graph: PublishableWorkflow
): Promise<{ orphans: string[] }> {
  const wfName = workflowDocName(orgSlug, graph.slug);
  const existing = await client
    .get<{ states?: { state: string }[]; transitions?: { action: string }[] }>("Workflow", wfName)
    .catch(() => null);

  await dropGlobal(client, "Workflow", wfName);
  const orphans: string[] = [];
  for (const s of existing?.states ?? []) {
    if (!(await dropGlobal(client, "Workflow State", s.state))) orphans.push(s.state);
  }
  for (const t of existing?.transitions ?? []) await dropGlobal(client, "Workflow Action Master", t.action);

  invalidateCache(`meta:${graph.driverDoctype}`);
  return { orphans };
}

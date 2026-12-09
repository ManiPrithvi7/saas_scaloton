import type { ERPNextClientInstance } from "@/lib/erpnext/client-factory";
import { getCapability } from "@/lib/workflow/capabilities";
import { findRun, recordRun, type ResolvedTransition, type RunKey, type RunOutcome } from "@/lib/workflow/store";

export type GateReceipt = {
  capabilityKey: string;
  status: RunOutcome["status"];
  detail: string;
  /** True when the receipt came from an earlier run instead of a fresh call. */
  reused: boolean;
};

export type GateOutcome = { blocked: false; receipt?: GateReceipt } | { blocked: true; error: string };

/** A prior attempt is read as a row; only `status` and the recorded id matter. */
export type RunStore = {
  findRun: (key: RunKey) => Promise<{ status: string; detail: string | null } | null>;
  recordRun: (
    params: RunKey & { orgId: string; doctype: string; actorUserId: string | null },
    outcome: RunOutcome
  ) => Promise<unknown>;
};

const prismaRuns: RunStore = { findRun, recordRun };

/**
 * Run the capability authored onto this transition before ERPNext is asked to move
 * the record. A hard gate stops the transition so the state cannot advance; a soft
 * one records the failure and lets it through.
 *
 * A capability that already succeeded for this record and stage is never run twice,
 * so pressing the button again cannot raise a second Sales Order.
 */
export async function runCapabilityGate(
  params: {
    client: ERPNextClientInstance;
    org: { orgId: string; orgSlug: string };
    doctype: string;
    docname: string;
    doc: Record<string, unknown>;
    actorUserId: string | null;
    resolved: ResolvedTransition;
  },
  runs: RunStore = prismaRuns
): Promise<GateOutcome> {
  const { action, flow } = params.resolved;
  if (!action.capabilityKey) return { blocked: false };

  const capability = getCapability(action.capabilityKey);
  if (!capability) {
    return { blocked: true, error: `Capability "${action.capabilityKey}" is not available on this deployment` };
  }

  const key: RunKey = {
    workflowId: flow.id,
    docname: params.docname,
    stageKey: action.fromStageKey,
    capabilityKey: capability.key,
  };
  const prior = await runs.findRun(key);
  if (prior?.status === "succeeded") {
    return {
      blocked: false,
      receipt: { capabilityKey: capability.key, status: "succeeded", detail: prior.detail ?? "", reused: true },
    };
  }

  const recordParams = { ...key, orgId: params.org.orgId, doctype: params.doctype, actorUserId: params.actorUserId };
  try {
    const detail = await capability.run({
      client: params.client,
      orgSlug: params.org.orgSlug,
      doctype: params.doctype,
      docname: params.docname,
      doc: params.doc,
      stageKey: action.fromStageKey,
    });
    await runs.recordRun(recordParams, { status: "succeeded", detail });
    return { blocked: false, receipt: { capabilityKey: capability.key, status: "succeeded", detail, reused: false } };
  } catch (err) {
    const detail = err instanceof Error ? err.message : "Capability failed";
    await runs.recordRun(recordParams, { status: "failed", detail });
    if (action.gate === "hard") return { blocked: true, error: detail };
    return { blocked: false, receipt: { capabilityKey: capability.key, status: "failed", detail, reused: false } };
  }
}

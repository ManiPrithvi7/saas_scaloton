import { test, expect } from "@playwright/test";
import { publishWorkflow, validateWorkflowGraph, type PublishableWorkflow } from "../src/lib/workflow/erp-publish";

const stage = (key: string, order: number) => ({
  key,
  label: key,
  order,
  docStatus: 0,
  allowEdit: "System Manager",
  erpStateName: null,
});
const action = (name: string, fromStageKey: string, toStageKey: string) => ({
  name,
  fromStageKey,
  toStageKey,
  allowedRole: "System Manager",
  condition: null,
});
const graph = (over: Partial<PublishableWorkflow> = {}): PublishableWorkflow => ({
  slug: "claim-flow",
  driverDoctype: "acme-claim",
  stages: [stage("open", 0), stage("review", 1)],
  actions: [action("Send", "open", "review")],
  ...over,
});

test.describe("workflow graph validation", () => {
  test("accepts a connected graph, with or without conditions", () => {
    expect(validateWorkflowGraph(graph())).toBeNull();
    expect(
      validateWorkflowGraph({
        ...graph(),
        actions: [
          { ...action("Send", "open", "review"), condition: "doc.amount > 1000" },
          action("Archive", "review", "open"),
        ],
      })
    ).toBeNull();
  });

  test("rejects a workflow with no stages", () => {
    expect(validateWorkflowGraph(graph({ stages: [], actions: [] }))).toMatch(/at least one stage/i);
  });

  test("rejects duplicate stage keys", () => {
    expect(
      validateWorkflowGraph(graph({ stages: [stage("open", 0), stage("open", 1)], actions: [] }))
    ).toMatch(/unique/i);
  });

  test("rejects an action starting from a missing stage", () => {
    expect(
      validateWorkflowGraph(graph({ actions: [action("Send", "gone", "review")] }))
    ).toMatch(/starts from a stage/i);
  });

  test("rejects an action leading to a missing stage", () => {
    expect(
      validateWorkflowGraph(graph({ actions: [action("Send", "open", "gone")] }))
    ).toMatch(/leads to a stage/i);
  });

  test("rejects a transition that loops back onto its own stage", () => {
    expect(
      validateWorkflowGraph(graph({ actions: [action("Nudge", "open", "open")] }))
    ).toMatch(/own stage/i);
  });
});

/** Frappe's required Role links, measured on the live v16.9.1 site. */
test.describe("published Workflow document", () => {
  const publishWith = async (over: Partial<PublishableWorkflow>) => {
    let created: Record<string, unknown> | null = null;
    const client = {
      get: async () => null,
      list: async () => ({ data: [], total: 0 }),
      create: async (_doctype: string, payload: Record<string, unknown>) => {
        if (_doctype === "Workflow") created = payload;
        return { name: "x" };
      },
      delete: async () => ({}),
      postMethodPath: async () => ({}),
    } as unknown as Parameters<typeof publishWorkflow>[0];
    await publishWorkflow(client, "acme", graph(over));
    return created as unknown as { states: Record<string, unknown>[]; transitions: Record<string, unknown>[] };
  };

  test("gives every state an editing role even when the author left it open", async () => {
    const doc = await publishWith({
      stages: [graph().stages[0]!, { ...graph().stages[1]!, allowEdit: null }],
    });
    expect(doc.states.map((s) => s.allow_edit)).toEqual(["System Manager", "System Manager"]);
  });

  test("uses Frappe's everybody role for a transition with no role set", async () => {
    const doc = await publishWith({
      actions: [{ ...graph().actions[0]!, allowedRole: null }],
    });
    expect(doc.transitions[0]!.allowed).toBe("All");
  });
});

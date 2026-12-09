import { test, expect } from "@playwright/test";
import { runCapabilityGate, type RunStore } from "../src/lib/workflow/gate";
import type { ResolvedTransition } from "../src/lib/workflow/store";
import type { ERPNextClientInstance } from "../src/lib/erpnext/client-factory";

type Prior = { status: string; detail: string | null } | null;
type FakeStore = RunStore & { recorded: Record<string, unknown>[] };

function fakeStore(prior: Prior = null): FakeStore {
  const recorded: Record<string, unknown>[] = [];
  return {
    recorded,
    findRun: async () => prior,
    recordRun: async (params, outcome) => {
      recorded.push({ ...params, ...outcome });
    },
  };
}

/** Only the columns the gate reads are set; the fixture is widened through the row type. */
function resolved(over: Partial<{ gate: string; capabilityKey: string | null }> = {}) {
  return {
    flow: { id: "wf_1", slug: "claim" },
    action: {
      name: "Approve",
      fromStageKey: "review",
      toStageKey: "done",
      gate: "hard",
      capabilityKey: "create-linked-sales-order",
      ...over,
    },
  } as unknown as ResolvedTransition;
}

/** A client whose Sales Order create succeeds, plus the call count. */
function okClient() {
  const calls: Record<string, unknown>[] = [];
  const client = {
    create: async (_doctype: string, payload: Record<string, unknown>) => {
      calls.push(payload);
      return { name: `SO-${calls.length}` };
    },
    parseError: () => ({ status: 417, message: "unreachable in this stub" }),
  };
  return { client: client as unknown as ERPNextClientInstance, calls };
}

function failingClient(message: string) {
  const client = {
    create: async () => {
      throw new Error("Request failed with status code 417");
    },
    parseError: () => ({ status: 417, message }),
  };
  return client as unknown as ERPNextClientInstance;
}

const args = (client: ERPNextClientInstance, transition: ResolvedTransition) => ({
  client,
  org: { orgId: "org_1", orgSlug: "acme" },
  doctype: "acme-claim",
  docname: "C-1",
  doc: { customer: "Cust-1", item: "ITEM-1", qty: 2 },
  actorUserId: "user_1",
  resolved: transition,
});

test.describe("capability gate", () => {
  test("an action without a capability reaches no store", async () => {
    const runs = fakeStore();
    const { client } = okClient();
    expect(await runCapabilityGate(args(client, resolved({ capabilityKey: null })), runs)).toEqual({
      blocked: false,
    });
    expect(runs.recorded).toEqual([]);
  });

  test("a capability the build does not have blocks rather than passing quietly", async () => {
    const runs = fakeStore();
    const { client, calls } = okClient();
    const outcome = await runCapabilityGate(args(client, resolved({ capabilityKey: "send-e-invoice" })), runs);
    expect(outcome).toEqual({ blocked: true, error: expect.stringMatching(/send-e-invoice/) });
    expect(calls).toEqual([]);
  });

  test("a hard gate blocks and leaves a failed receipt", async () => {
    const runs = fakeStore();
    const outcome = await runCapabilityGate(args(failingClient("Customer Cust-1 does not exist"), resolved()), runs);
    expect(outcome).toEqual({
      blocked: true,
      error: "Sales Order could not be raised: Customer Cust-1 does not exist",
    });
    expect(runs.recorded[0]).toMatchObject({
      status: "failed",
      workflowId: "wf_1",
      docname: "C-1",
      stageKey: "review",
      capabilityKey: "create-linked-sales-order",
      orgId: "org_1",
      actorUserId: "user_1",
    });
  });

  test("a soft gate lets the transition through with the failure recorded", async () => {
    const runs = fakeStore();
    const outcome = await runCapabilityGate(
      args(failingClient("no Company for this customer"), resolved({ gate: "soft" })),
      runs
    );
    expect(outcome).toEqual({
      blocked: false,
      receipt: {
        capabilityKey: "create-linked-sales-order",
        status: "failed",
        detail: "Sales Order could not be raised: no Company for this customer",
        reused: false,
      },
    });
    expect(runs.recorded[0].status).toBe("failed");
  });

  test("a succeeded receipt short-circuits the capability", async () => {
    const runs = fakeStore({ status: "succeeded", detail: "SO-1" });
    const { client, calls } = okClient();
    const outcome = await runCapabilityGate(args(client, resolved()), runs);
    expect(outcome).toEqual({
      blocked: false,
      receipt: { capabilityKey: "create-linked-sales-order", status: "succeeded", detail: "SO-1", reused: true },
    });
    expect(calls).toEqual([]);
    expect(runs.recorded).toEqual([]);
  });

  test("a failed receipt stays retryable", async () => {
    const runs = fakeStore({ status: "failed", detail: "boom" });
    const { client, calls } = okClient();
    const outcome = await runCapabilityGate(args(client, resolved()), runs);
    expect(calls).toHaveLength(1);
    expect(outcome).toEqual({
      blocked: false,
      receipt: { capabilityKey: "create-linked-sales-order", status: "succeeded", detail: "SO-1", reused: false },
    });
  });

  test("records the created order as the receipt detail", async () => {
    const runs = fakeStore();
    const { client } = okClient();
    await runCapabilityGate(args(client, resolved()), runs);
    expect(runs.recorded[0]).toMatchObject({ status: "succeeded", detail: "SO-1" });
  });
});

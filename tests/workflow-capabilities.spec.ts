import { test, expect } from "@playwright/test";
import { CAPABILITIES, getCapability, type CapabilityContext } from "../src/lib/workflow/capabilities";
import type { ERPNextClientInstance } from "../src/lib/erpnext/client-factory";

/** create() is generic on the client, so stubs are widened through unknown. */
type Stub = {
  create?: (doctype: string, payload: Record<string, unknown>) => Promise<unknown>;
  parseError?: (err: unknown) => { status: number; message: string };
};

const ctx = (doc: Record<string, unknown>, stub: Stub): CapabilityContext => ({
  client: stub as unknown as ERPNextClientInstance,
  orgSlug: "acme",
  doctype: "acme-claim",
  docname: "C-1",
  doc,
  stageKey: "review",
});

test.describe("workflow capability registry", () => {
  test("exposes exactly the one implemented capability", () => {
    expect(Object.keys(CAPABILITIES)).toEqual(["create-linked-sales-order"]);
  });

  test("unknown and absent keys resolve to nothing", () => {
    expect(getCapability("send-e-invoice")).toBeNull();
    expect(getCapability(null)).toBeNull();
    expect(getCapability(undefined)).toBeNull();
  });

  test("names the missing field instead of calling ERPNext", async () => {
    let called = false;
    const client = { create: async () => { called = true; return { name: "SO-1" }; } };
    await expect(
      getCapability("create-linked-sales-order")!.run(ctx({ customer: "Cust-1" }, client))
    ).rejects.toThrow(/acme-claim\.item is required/i);
    expect(called).toBe(false);
  });

  test("passes the linked record through as one draft order line", async () => {
    const seen: Record<string, unknown>[] = [];
    const client = {
      create: async (doctype: string, payload: Record<string, unknown>) => {
        seen.push({ doctype, ...payload });
        return { name: "SO-9" };
      },
    };
    const name = await getCapability("create-linked-sales-order")!.run(
      ctx({ customer: "Cust-1", item: "ITEM-1", qty: 3 }, client)
    );
    expect(name).toBe("SO-9");
    expect(seen[0].doctype).toBe("Sales Order");
    expect(seen[0].items).toEqual([{ item_code: "ITEM-1", qty: 3 }]);
  });

  test("defaults a missing or nonsense qty to 1", async () => {
    const payloads: Record<string, unknown>[] = [];
    const client = {
      create: async (_dt: string, payload: Record<string, unknown>) => {
        payloads.push(payload);
        return { name: "SO-1" };
      },
    };
    const cap = getCapability("create-linked-sales-order")!;
    await cap.run(ctx({ customer: "C", item: "I" }, client));
    await cap.run(ctx({ customer: "C", item: "I", qty: -4 }, client));
    expect(payloads.map((p) => (p.items as { qty: number }[])[0].qty)).toEqual([1, 1]);
  });

  test("surfaces ERPNext's objection rather than the axios status", async () => {
    const client = {
      create: async () => {
        throw new Error("Request failed with status code 417");
      },
      parseError: () => ({ status: 417, message: "Customer Cust-1 does not exist" }),
    };
    await expect(
      getCapability("create-linked-sales-order")!.run(ctx({ customer: "Cust-1", item: "ITEM-1" }, client))
    ).rejects.toThrow(/Sales Order could not be raised: Customer Cust-1 does not exist/);
  });
});

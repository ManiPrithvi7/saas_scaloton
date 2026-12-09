import type { ERPNextClientInstance } from "@/lib/erpnext/client-factory";

/**
 * A capability is one side effect a workflow gate may require before a transition
 * is allowed. It runs inside the user's own request, with their own ERPNext
 * credentials, so it cannot reach further than the user already can.
 *
 * Resolve with the linked record loaded; return a short identifier that gets
 * recorded as the idempotency receipt in CapabilityRun.detail.
 */
export type CapabilityContext = {
  client: ERPNextClientInstance;
  orgSlug: string;
  /** Doctype of the record the transition is running on */
  doctype: string;
  docname: string;
  doc: Record<string, unknown>;
  stageKey: string;
};

export type Capability = {
  key: string;
  label: string;
  /** Throws with the reason when the gate should not open. */
  run: (ctx: CapabilityContext) => Promise<string>;
};

function requireValue(doc: Record<string, unknown>, field: string, doctype: string): string {
  const value = doc[field];
  if (typeof value !== "string" || !value.trim()) {
    throw new Error(`${doctype}.${field} is required to raise the Sales Order`);
  }
  return value;
}

/**
 * The driver record must carry `customer` and `item`; `qty` defaults to 1.
 * Deliberately narrow — the point of the stub is to prove a gate can block a
 * transition, not to model every Sales Order input.
 */
const createLinkedSalesOrder: Capability = {
  key: "create-linked-sales-order",
  label: "Create a Sales Order for the linked customer",
  async run({ client, doctype, doc }) {
    const customer = requireValue(doc, "customer", doctype);
    const item = requireValue(doc, "item", doctype);
    const rawQty = doc.qty;
    const qty = typeof rawQty === "number" && rawQty > 0 ? rawQty : 1;

    let order: unknown;
    try {
      order = await client.create("Sales Order", {
        customer,
        date: new Date().toISOString().slice(0, 10),
        items: [{ item_code: item, qty }],
      });
    } catch (err) {
      // Axios alone gives "Request failed with status code 417"; the gate has to
      // tell the admin what ERPNext actually objected to.
      const { message } = client.parseError(err);
      throw new Error(`Sales Order could not be raised: ${message}`);
    }
    const name = (order as { name?: string }).name;
    if (!name) throw new Error("ERPNext created the Sales Order but returned no name");
    return name;
  },
};

export const CAPABILITIES: Record<string, Capability> = {
  [createLinkedSalesOrder.key]: createLinkedSalesOrder,
};

export function getCapability(key: string | null | undefined): Capability | null {
  if (!key) return null;
  return CAPABILITIES[key] ?? null;
}

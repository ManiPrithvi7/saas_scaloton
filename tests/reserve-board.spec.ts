import { test, expect } from "@playwright/test";
import {
  isCountdownState,
  isWaitingState,
  splitReserveCards,
  stageLabelOf,
  actionLabel,
  toReserveCards,
  reserveHref,
} from "../src/lib/reserves/board";
import type { ReserveInboxItem } from "../src/lib/reserves/client";

function item(over: Partial<ReserveInboxItem> = {}): ReserveInboxItem {
  return {
    name: "RR-0007",
    state: "Pending HOD Approval",
    revision: 3,
    salesOrder: "SO-0042",
    customer: "Acme Traders",
    itemCode: "WIRE-2.5",
    itemName: "Copper wire 2.5 mm",
    requiredKg: "4.500",
    pool: "RP-acme-v03-WIRE-2-5",
    expiresAt: "2026-12-09T14:22:00+00:00",
    owner: "hod@acme.test",
    modified: "2026-12-09 10:22:00",
    actions: ["approve", "reassign_and_approve"],
    ...over,
  };
}

const departmentOf = (owner: string | null) => (owner === "hod@acme.test" ? "Production" : null);

test.describe("Reserve cards on the board", () => {
  test("a release keeps the shape the board already renders", () => {
    const [card] = toReserveCards([item()], departmentOf);
    expect(card).toMatchObject({
      name: "RR-0007",
      doctype: "Reserve Release",
      title: "WIRE-2.5 · 4.500 kg",
      subtitle: "SO-0042",
      href: reserveHref("RR-0007"),
      stageLabel: "Awaiting HOD",
      department: "Production",
    });
    expect(card?.actionNames).toEqual(["Approve", "Reassign"]);
  });

  test("the card links to the reserve view, not a module route", () => {
    expect(reserveHref("RR/0007 x")).toBe(`/dashboard/reserves/${encodeURIComponent("RR/0007 x")}`);
  });

  test("an unrouted release still renders, with its own label", () => {
    const [card] = toReserveCards([item({ state: null, actions: [] })], departmentOf);
    expect(card?.stageLabel).toBe("Unrouted");
    expect(card?.stageKey).toBeNull();
    expect(stageLabelOf("Some Future State")).toBe("Some Future State");
  });

  test("a release with no readable item code is still a card", () => {
    const [card] = toReserveCards([item({ itemCode: null, requiredKg: null })], departmentOf);
    expect(card?.title).toBe("RR-0007");
  });

  test("waiting siblings get a label that does not promise held stock", () => {
    expect(stageLabelOf("Needs Supply")).toBe("Needs supply");
    expect(stageLabelOf("Waiting for Sibling Supply")).toBe("Waiting on sibling");
    expect(isWaitingState("Waiting for Sibling Supply")).toBe(true);
    expect(isWaitingState("Pending HOD Approval")).toBe(false);
  });

  test("only states with stock actually held behind a deadline count down", () => {
    expect(isCountdownState("Pending HOD Approval")).toBe(true);
    expect(isCountdownState("Approved / Committed")).toBe(true);
    for (const state of ["Needs Supply", "Waiting for Sibling Supply", "External Purchase", "Expired", null]) {
      expect(isCountdownState(state)).toBe(false);
    }
  });

  test("terminal releases leave Tasks even when an action is still offered", () => {
    const split = splitReserveCards(
      toReserveCards(
        [
          item({ name: "RR-1", state: "Expired", actions: ["override_external"] }),
          item({ name: "RR-2", state: "Received", actions: [] }),
          item({ name: "RR-3", state: "Pending HOD Approval", actions: ["approve"] }),
          item({ name: "RR-4", state: "Needs Supply", actions: [] }),
        ],
        departmentOf
      )
    );
    expect(split.completed.map((c) => c.name)).toEqual(["RR-1", "RR-2"]);
    expect(split.tasks.map((c) => c.name)).toEqual(["RR-3"]);
    expect(split.upcoming.map((c) => c.name)).toEqual(["RR-4"]);
  });

  test("an unknown state is never dropped", () => {
    const split = splitReserveCards(toReserveCards([item({ state: "Partially Dispatched", actions: [] })], departmentOf));
    expect(split.upcoming.map((c) => c.name)).toEqual(["RR-0007"]);
  });

  test("an action the extension invented passes through instead of vanishing", () => {
    expect(actionLabel("archive_release")).toBe("archive_release");
    expect(actionLabel("dispatch")).toBe("Record dispatch");
    expect(actionLabel("receive")).toBe("Record receipt");
  });
});

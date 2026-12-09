import { test, expect } from "@playwright/test";
import {
  bucketCards,
  byModifiedDesc,
  isTerminalStage,
  stateNameOf,
  type BoardMove,
  type BoardStage,
  type RawCard,
} from "../src/lib/board/bucket";

const stages: BoardStage[] = [
  { key: "open", label: "Open", order: 0 },
  { key: "review", label: "In review", order: 1 },
  { key: "done", label: "Done", order: 2 },
];

const moves: BoardMove[] = [
  { name: "Send to review", fromStageKey: "open", toStageKey: "review", allowedRole: null },
  { name: "Approve", fromStageKey: "review", toStageKey: "done", allowedRole: "Sales Manager" },
];

function card(over: Partial<RawCard> = {}): RawCard {
  return {
    name: "REC-0001",
    title: "Broken washer",
    href: "/dashboard/sales/claims/REC-0001",
    state: "FO-acme-claims-open",
    owner: "dana@example.com",
    modified: "2026-12-04 10:00:00",
    ...over,
  };
}

function bucket(cards: RawCard[], roles = ["Sales User", "All"]) {
  return bucketCards({
    cards,
    doctype: "FO-acme-claims-Claim",
    stages,
    moves,
    orgSlug: "acme",
    workflowSlug: "claims",
    roles,
    departmentOf: (owner) => (owner === "dana@example.com" ? "Service" : null),
  });
}

test.describe("3-row board bucketing", () => {
  test("the state name a stage was published under wins over the default", () => {
    expect(stateNameOf("acme", "claims", { key: "open", label: "Open", order: 0 })).toBe(
      "FO-acme-claims-open"
    );
    expect(
      stateNameOf("acme", "claims", { key: "open", label: "Open", order: 0, erpStateName: "Legacy Open" })
    ).toBe("Legacy Open");
  });

  test("a stage with no way out is the completed row", () => {
    expect(isTerminalStage(moves, "review")).toBe(false);
    expect(isTerminalStage(moves, "done")).toBe(true);

    const rows = bucket([card({ state: "FO-acme-claims-done" })]);
    expect(rows.completed.map((c) => c.name)).toEqual(["REC-0001"]);
    expect(rows.tasks).toHaveLength(0);
  });

  test("an unqualified move puts the record in Tasks", () => {
    const rows = bucket([card()]);
    expect(rows.tasks).toHaveLength(1);
    expect(rows.tasks[0].actionNames).toEqual(["Send to review"]);
    expect(rows.tasks[0].stageLabel).toBe("Open");
    expect(rows.tasks[0].department).toBe("Service");
  });

  test("a move gated on another role leaves the record Upcoming", () => {
    const rows = bucket([card({ state: "FO-acme-claims-review" })]);
    expect(rows.upcoming.map((c) => c.stageLabel)).toEqual(["In review"]);
    expect(rows.tasks).toHaveLength(0);

    const manager = bucket([card({ state: "FO-acme-claims-review" })], ["Sales Manager", "All"]);
    expect(manager.tasks.map((c) => c.actionNames)).toEqual([["Approve"]]);
  });

  test("records the graph does not recognise stay visible as Upcoming", () => {
    const rows = bucket([
      card({ name: "REC-0002", state: null }),
      card({ name: "REC-0003", state: "Retired stage" }),
    ]);
    expect(rows.upcoming.map((c) => c.name)).toEqual(["REC-0002", "REC-0003"]);
    expect(rows.upcoming.every((c) => c.stageLabel === "Not started")).toBe(true);
    expect(rows.upcoming.every((c) => c.stageKey === null)).toBe(true);
  });

  test("every card lands in exactly one row", () => {
    const rows = bucket([
      card(),
      card({ name: "REC-0002", state: "FO-acme-claims-review" }),
      card({ name: "REC-0003", state: "FO-acme-claims-done" }),
      card({ name: "REC-0004", state: null }),
    ]);
    const total = rows.tasks.length + rows.upcoming.length + rows.completed.length;
    expect(total).toBe(4);
  });

  test("completed cards order newest first", () => {
    const sorted = [
      card({ name: "A", modified: "2026-12-01 09:00:00" }),
      card({ name: "B", modified: "2026-12-04 09:00:00" }),
      card({ name: "C", modified: null }),
    ].sort(byModifiedDesc);
    expect(sorted.map((c) => c.name)).toEqual(["B", "A", "C"]);
  });
});

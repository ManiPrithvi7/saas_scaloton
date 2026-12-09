import { test, expect } from "@playwright/test";
import { toPublishable, workflowSlugify } from "../src/lib/workflow/authoring";

test.describe("workflowSlugify", () => {
  test("slugifies the name", () => {
    expect(workflowSlugify("  Warranty claims ")).toBe("warranty-claims");
  });

  test("falls back for a name with nothing usable", () => {
    expect(workflowSlugify("   ")).toBe("workflow");
  });

  test("never produces the reserved create-page slug", () => {
    const slug = workflowSlugify("New");
    expect(slug).not.toBe("new");
    expect(slug.startsWith("new-")).toBe(true);
  });
});

test.describe("toPublishable", () => {
  test("coalesces absent optionals to null for the Frappe doc payload", () => {
    const publishable = toPublishable({
      slug: "claims",
      driverDoctype: "FO_acme_claims_claim",
      stages: [{ key: "open", label: "Open", order: 0, docStatus: 0 }],
      actions: [{ name: "Approve", fromStageKey: "open", toStageKey: "open" }],
    });

    expect(publishable.stages[0]).toEqual({
      key: "open",
      label: "Open",
      order: 0,
      docStatus: 0,
      allowEdit: null,
      erpStateName: null,
    });
    expect(publishable.actions[0]).toEqual({
      name: "Approve",
      fromStageKey: "open",
      toStageKey: "open",
      allowedRole: null,
      condition: null,
    });
  });

  test("keeps the authored order and the previously published state names", () => {
    const publishable = toPublishable({
      slug: "claims",
      driverDoctype: "Sales Order",
      stages: [
        { key: "triage", label: "Triage", order: 0, docStatus: 0, erpStateName: "FO-acme-claims-triage" },
        { key: "review", label: "Review", order: 1, docStatus: 1, allowEdit: "Sales Manager" },
      ],
      actions: [],
    });

    expect(publishable.stages.map((s) => s.key)).toEqual(["triage", "review"]);
    expect(publishable.stages[0].erpStateName).toBe("FO-acme-claims-triage");
    expect(publishable.stages[1].allowEdit).toBe("Sales Manager");
  });
});

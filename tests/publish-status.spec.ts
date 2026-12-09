import { test, expect } from "@playwright/test";
import { isFieldSchemaStale } from "../src/lib/modules/publish-status";

const MIN = 60_000;

test.describe("isFieldSchemaStale", () => {
  test("a draft with no ERP side is never stale", () => {
    const now = new Date("2026-11-23T10:00:00Z");
    expect(
      isFieldSchemaStale({ erpnextDoctype: null, publishedAt: null, updatedAt: now })
    ).toBe(false);
  });

  test("the publish write itself does not look stale", () => {
    const publishedAt = new Date("2026-11-23T10:00:00Z");
    expect(
      isFieldSchemaStale({
        erpnextDoctype: "acme-warranty",
        publishedAt,
        updatedAt: new Date(publishedAt.getTime() + 4_000),
      })
    ).toBe(false);
  });

  test("editing fields after a publish makes it stale", () => {
    const publishedAt = new Date("2026-11-23T10:00:00Z");
    expect(
      isFieldSchemaStale({
        erpnextDoctype: "acme-warranty",
        publishedAt,
        updatedAt: new Date(publishedAt.getTime() + MIN),
      })
    ).toBe(true);
  });
});

import { test, expect } from "@playwright/test";
import { CORE_DOC_ROUTES } from "../src/lib/erpnext/core-doc-routes";
import {
  assignSlug,
  buildDocHref,
  doctypeToSlug,
  isReservedSlug,
  moduleToSlug,
} from "../src/lib/erpnext/slugs";

test.describe("slug utilities", () => {
  // Core routes may define a friendly display slug (e.g. Account -> chart-of-accounts).
  // assignSlug always receives the route's preferred slug, so the natural slug only
  // needs to match when a route does not override it.
  const CUSTOM_SLUG_DOCTYPES = new Set(
    CORE_DOC_ROUTES.filter((r) => doctypeToSlug(r.doctype) !== r.doctypeSlug).map((r) => r.doctype)
  );

  test("round-trips core DocTypes to expected slugs", () => {
    for (const route of CORE_DOC_ROUTES) {
      if (!CUSTOM_SLUG_DOCTYPES.has(route.doctype)) {
        expect(doctypeToSlug(route.doctype)).toBe(route.doctypeSlug);
      }
      expect(buildDocHref(route.moduleSlug, route.doctypeSlug)).toBe(
        `/dashboard/${route.moduleSlug}/${route.doctypeSlug}`
      );
      expect(buildDocHref(route.moduleSlug, route.doctypeSlug, "new")).toBe(
        `/dashboard/${route.moduleSlug}/${route.doctypeSlug}/new`
      );
    }
  });

  test("no slug collisions among core DocTypes", () => {
    const used = new Set<string>();
    for (const route of CORE_DOC_ROUTES) {
      const slug = assignSlug(route.doctype, used, route.doctypeSlug);
      expect(slug).toBe(route.doctypeSlug);
    }
    expect(used.size).toBe(CORE_DOC_ROUTES.length);
  });

  test("new is reserved and not assigned as doctype slug", () => {
    expect(isReservedSlug("new")).toBe(true);
    const used = new Set<string>();
    const slug = assignSlug("New", used);
    expect(slug).not.toBe("new");
  });

  test("maps ERPNext module names to dashboard slugs", () => {
    expect(moduleToSlug("Selling")).toBe("sales");
    expect(moduleToSlug("Buying")).toBe("buying");
    expect(moduleToSlug("Stock")).toBe("stock");
    expect(moduleToSlug("CRM")).toBe("crm");
    expect(moduleToSlug("Accounts")).toBe("accounts");
  });
});

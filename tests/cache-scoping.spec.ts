import { test, expect } from "@playwright/test";
import type { Session } from "next-auth";
import {
  COMPANY_SCOPED_DOCTYPES,
  ORG_SHARED_LOOKUP_DOCTYPES,
  dataCacheScope,
  isOrgSharedLookup,
} from "../src/lib/erpnext/org-scope";
import { docCacheKey } from "../src/lib/erpnext/cache";

const owner = { user: { id: "user-1", orgId: "org-1" }, expires: "2099-01-01" } as Session;
const teammate = { user: { id: "user-2", orgId: "org-1" }, expires: "2099-01-01" } as Session;
const otherOrg = { user: { id: "user-3", orgId: "org-2" }, expires: "2099-01-01" } as Session;

test.describe("cache grain", () => {
  test("the org-shared set is an allowlist, not everything that looks like a master", () => {
    expect(isOrgSharedLookup("Item")).toBe(true);
    expect(isOrgSharedLookup(" Item ")).toBe(true);
    expect(isOrgSharedLookup("Sales Invoice")).toBe(false);
    expect(isOrgSharedLookup("Employee")).toBe(false);
  });

  test("a transactional document is never org-shared", () => {
    // Company is the one deliberate exception: it *is* the org's own record, so
    // every member resolving it resolves the same row.
    const overlap = [...ORG_SHARED_LOOKUP_DOCTYPES].filter((d) => COMPANY_SCOPED_DOCTYPES.has(d));
    expect(overlap).toEqual(["Company"]);
  });

  test("masters are shared inside an org and separated across orgs", () => {
    expect(dataCacheScope(owner, "Item")).toBe("o:org-1");
    expect(dataCacheScope(teammate, "Item")).toBe(dataCacheScope(owner, "Item"));
    expect(dataCacheScope(otherOrg, "Item")).toBe("o:org-2");
  });

  test("anything off the allowlist is per member within the org", () => {
    expect(dataCacheScope(owner, "Sales Order")).toBe("o:org-1:u:user-1");
    expect(dataCacheScope(teammate, "Sales Order")).toBe("o:org-1:u:user-2");
    expect(dataCacheScope(teammate, "Sales Order")).not.toBe(dataCacheScope(owner, "Sales Order"));
  });

  test("an id that extends another does not inherit its scope", () => {
    const neighbour = { user: { id: "user-12", orgId: "org-1" }, expires: "2099-01-01" } as Session;
    expect(dataCacheScope(neighbour, "Sales Order")).not.toBe(dataCacheScope(owner, "Sales Order"));
  });

  test("a single document stays principal-keyed even for an org-shared master", () => {
    const asOwner = docCacheKey({ site: "s", orgId: "org-1", userId: "user-1", doctype: "Item", name: "ITEM-1" });
    const asTeammate = docCacheKey({
      site: "s",
      orgId: "org-1",
      userId: "user-2",
      doctype: "Item",
      name: "ITEM-1",
    });
    // Item's *list* is the same for both; whether either may read this *row* is not.
    expect(asOwner).not.toBe(asTeammate);
    expect(docCacheKey({ site: "s", orgId: "org-2", userId: "user-1", doctype: "Item", name: "ITEM-1" })).not.toBe(
      asOwner
    );
  });
});

import { test, expect } from "@playwright/test";
import type { Session } from "next-auth";
import { linkSearchCacheKey } from "../src/lib/erpnext/link-options-cache";
import { isOrgScopedUserLink } from "../src/lib/team/link-scope";
import {
  filterOrgMemberUserOptions,
  linkSearchOrgScope,
} from "../src/lib/team/org-member-users";

const admin = { user: { id: "user-1", orgId: "org-1" }, expires: "2099-01-01" } as Session;
const teammate = { user: { id: "user-2", orgId: "org-1" }, expires: "2099-01-01" } as Session;
const otherOrg = { user: { id: "user-3", orgId: "org-2" }, expires: "2099-01-01" } as Session;

test.describe("org-member-users", () => {
  test("isOrgScopedUserLink matches User doctype only", () => {
    expect(isOrgScopedUserLink("User")).toBe(true);
    expect(isOrgScopedUserLink("Customer")).toBe(false);
  });

  test("link-search scope is the organization, not the caller", () => {
    expect(linkSearchOrgScope(admin, "Customer")).toBe("o:org-1");
    expect(linkSearchOrgScope(teammate, "Customer")).toBe(linkSearchOrgScope(admin, "Customer"));
    expect(linkSearchOrgScope(otherOrg, "Customer")).toBe("o:org-2");
  });

  test("User link scope keeps two orgs on separate keys", () => {
    const a = linkSearchCacheKey("User", "Sales Order", "", "", linkSearchOrgScope(admin, "User"));
    const b = linkSearchCacheKey("User", "Sales Order", "", "", linkSearchOrgScope(otherOrg, "User"));
    expect(a).toContain("o:org-1:org:org-1");
    expect(a).not.toBe(b);
  });

  test("filterOrgMemberUserOptions searches by name and email value", () => {
    const options = [
      { value: "alice@acme.com", description: "Alice Admin" },
      { value: "bob@acme.com", description: "Bob Member" },
    ];

    const all = filterOrgMemberUserOptions(options, "", 10);
    expect(all.results).toHaveLength(2);

    const alice = filterOrgMemberUserOptions(options, "alice", 10);
    expect(alice.results.map((r) => r.value)).toEqual(["alice@acme.com"]);

    const byName = filterOrgMemberUserOptions(options, "bob member", 10);
    expect(byName.results.map((r) => r.value)).toEqual(["bob@acme.com"]);
  });
});

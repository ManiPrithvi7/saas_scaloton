import { test, expect } from "@playwright/test";
import type { Session } from "next-auth";
import {
  formFieldOptionsCacheKey,
  formSelectListCacheKey,
} from "../src/lib/erpnext/form-select-options";
import { looksLikeDoctypeName } from "../src/lib/erpnext/select-options";

const session = { user: { id: "user-1", orgId: "org-1" }, expires: "2099-01-01" } as Session;
const teammate = { user: { id: "user-2", orgId: "org-1" }, expires: "2099-01-01" } as Session;
const otherOrg = { user: { id: "user-3", orgId: "org-2" }, expires: "2099-01-01" } as Session;

test.describe("form-select-options", () => {
  test("looksLikeDoctypeName accepts DocType names", () => {
    expect(looksLikeDoctypeName("Customer Group")).toBe(true);
    expect(looksLikeDoctypeName("Territory")).toBe(true);
    expect(looksLikeDoctypeName("Company\nIndividual")).toBe(false);
    expect(looksLikeDoctypeName("")).toBe(false);
  });

  test("cache keys are scoped per organization and doctype", () => {
    expect(formFieldOptionsCacheKey(session, "Customer")).toBe(
      "form-field-options:v2:o:org-1:Customer"
    );
    expect(formSelectListCacheKey(session, "Customer Group", "link", 100)).toBe(
      "form-select-link:v1:o:org-1:Customer Group:100"
    );
    expect(formSelectListCacheKey(session, "Currency", "list", 200)).toBe(
      "form-select-list:v1:o:org-1:Currency:200"
    );
  });

  test("members of one org share the key, another org does not", () => {
    expect(formFieldOptionsCacheKey(teammate, "Customer")).toBe(
      formFieldOptionsCacheKey(session, "Customer")
    );
    expect(formFieldOptionsCacheKey(otherOrg, "Customer")).not.toBe(
      formFieldOptionsCacheKey(session, "Customer")
    );
    expect(formSelectListCacheKey(otherOrg, "Customer Group", "link", 100)).toBe(
      "form-select-link:v1:o:org-2:Customer Group:100"
    );
  });
});

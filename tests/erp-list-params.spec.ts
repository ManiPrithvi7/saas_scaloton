import { test, expect } from "@playwright/test";
import { buildQueryString } from "../src/lib/erpnext/client-factory";

function params(query: string): URLSearchParams {
  return new URLSearchParams(query.replace(/^\?/, ""));
}

test.describe("list query string for the V2 endpoint", () => {
  test("sends the cap under both API versions' names", () => {
    const p = params(buildQueryString({ limit_page_length: 3 }));
    expect(p.get("limit_page_length")).toBe("3");
    expect(p.get("limit")).toBe("3");
  });

  test("sends the offset under both API versions' names", () => {
    const p = params(buildQueryString({ limit_start: 20 }));
    expect(p.get("limit_start")).toBe("20");
    expect(p.get("start")).toBe("20");
  });

  test("keeps the server default for a zero cap, which V2 reads as no rows", () => {
    const p = params(buildQueryString({ limit_page_length: 0 }));
    expect(p.get("limit_page_length")).toBe("0");
    expect(p.has("limit")).toBe(false);
  });

  test("sends nothing when the caller did not bound the list", () => {
    expect(buildQueryString({ fields: ["name"] })).toBe("?fields=%5B%22name%22%5D");
  });
});

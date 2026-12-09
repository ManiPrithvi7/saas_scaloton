import { NextRequest, NextResponse } from "next/server";
import { erpErrorResponse, requireAuth } from "@/lib/erpnext/api-handler";
import {
  getERPNextClientForSession,
  type ERPNextClientInstance,
} from "@/lib/erpnext/client";
import { assertLinkSearchPermitted } from "@/lib/erpnext/link-field-guard";
import {
  getLinkSearchCached,
  linkSearchCacheKey,
  LINK_OPTIONS_TTL_MS,
  setLinkSearchCached,
  withLinkSearchInFlight,
  type LinkSearchPayload,
} from "@/lib/erpnext/link-options-cache";
import { sanitizeQueryValue } from "@/lib/erpnext/validate-params";
import { validateDoctypeParam } from "@/lib/erpnext/validate-params";
import { isOrgScopedUserLink } from "@/lib/team/link-scope";
import {
  linkSearchOrgScope,
  searchOrgMemberUserLinks,
} from "@/lib/team/org-member-users";

/**
 * GET /api/erpnext/link-search?doctype=Customer+Group&q=acme&parentDoctype=Customer
 * Uses Frappe `search_link` (same as desk Link fields); falls back to name `like` list.
 */
export async function GET(request: NextRequest) {
  const session = await requireAuth(request);
  if (!session) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const { searchParams } = new URL(request.url);
  const dt = validateDoctypeParam(searchParams.get("doctype"));
  if (!dt.ok) return NextResponse.json({ error: dt.error }, { status: dt.status });

  const parentDt = searchParams.get("parentDoctype");
  const permitted = await assertLinkSearchPermitted(session, dt.doctype, parentDt);
  if (!permitted.ok) {
    return NextResponse.json({ error: permitted.error }, { status: permitted.status });
  }

  const q = sanitizeQueryValue(searchParams.get("q") ?? "");

  let fieldFilters: Record<string, string | number | boolean> | undefined;
  const rawFilters = searchParams.get("filters");
  if (rawFilters) {
    try {
      const parsed = JSON.parse(rawFilters) as unknown;
      if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
        fieldFilters = {};
        for (const [k, v] of Object.entries(parsed as Record<string, unknown>)) {
          if (typeof v === "string" || typeof v === "number" || typeof v === "boolean") {
            fieldFilters[k] = v;
          }
        }
        if (Object.keys(fieldFilters).length === 0) fieldFilters = undefined;
      }
    } catch {
      fieldFilters = undefined;
    }
  }

  const filterKey = fieldFilters ? JSON.stringify(fieldFilters) : "";
  // The organization, not the caller, is the boundary for lookup data — but the
  // entry must still carry it, or org A's Customer list answers org B's search.
  const linkScope = linkSearchOrgScope(session, permitted.doctype);
  const cached = getLinkSearchCached(permitted.doctype, parentDt, q, filterKey, linkScope);
  if (cached) return NextResponse.json(cached);

  const cacheKey = linkSearchCacheKey(permitted.doctype, parentDt, q, filterKey, linkScope);

  // Held so the outer catch maps with the client that already exists; building a
  // second one there turns a missing credential into an unrelated throw.
  let client: ERPNextClientInstance | undefined;
  try {
    const payload = await withLinkSearchInFlight(cacheKey, async () => {
      const hit = getLinkSearchCached(permitted.doctype, parentDt, q, filterKey, linkScope);
      if (hit) return hit;

      if (isOrgScopedUserLink(permitted.doctype)) {
        const body = await searchOrgMemberUserLinks(session, q, 20);
        setLinkSearchCached(permitted.doctype, parentDt, q, filterKey, body, LINK_OPTIONS_TTL_MS, linkScope);
        return body;
      }

      client = await getERPNextClientForSession(session);
      try {
        const results = await client.searchLink(permitted.doctype, q, 20, fieldFilters);
        const body: LinkSearchPayload = { results };
        setLinkSearchCached(permitted.doctype, parentDt, q, filterKey, body, LINK_OPTIONS_TTL_MS, linkScope);
        return body;
      } catch {
        const filters: (string | number | boolean | null)[][] = q ? [["name", "like", `%${q}%`]] : [];
        if (fieldFilters) {
          for (const [k, v] of Object.entries(fieldFilters)) {
            filters.push([k, "=", v]);
          }
        }
        const { data } = await client.list(permitted.doctype, {
          limit_page_length: 20,
          limit_start: 0,
          order_by: "modified desc",
          fields: ["name"],
          filters: filters.length ? filters : undefined,
        });
        const body: LinkSearchPayload = {
          results: data.map((row: unknown) => {
            const r = row as { name?: string };
            return { value: String(r.name ?? "") };
          }),
        };
        setLinkSearchCached(permitted.doctype, parentDt, q, filterKey, body, LINK_OPTIONS_TTL_MS, linkScope);
        return body;
      }
    });
    return NextResponse.json(payload);
  } catch (err) {
    const mapped = erpErrorResponse(err);
    if (mapped) return mapped;
    const { status, message } = client?.parseError(err) ?? {
      status: 502,
      message: err instanceof Error ? err.message : "Link search failed",
    };
    return NextResponse.json({ error: message }, { status });
  }
}

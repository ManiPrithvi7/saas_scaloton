import { getCached, setCached, withInFlight } from "@/lib/erpnext/cache";

export const LINK_OPTIONS_TTL_MS = 15 * 60 * 1000;

export type LinkSearchPayload = {
  results: { value: string; description?: string }[];
};

/** BFF link-search cache key (empty `q` = default option list). */
export function linkSearchCacheKey(
  linkDoctype: string,
  parentDoctype?: string | null,
  q = "",
  filtersKey = "",
  scopeKey = ""
): string {
  const scope = scopeKey ? scopeKey : "";
  return `link-search:v2:${linkDoctype}:${parentDoctype ?? ""}:${scope}:${q}:${filtersKey}`;
}

/** SSR per-doctype list cache key (shared with form-select-options). */
export function linkOptionsListCacheKey(
  userScope: string,
  linkDoctype: string,
  limit: number
): string {
  return `form-select-link:v1:${userScope}:${linkDoctype}:${limit}`;
}

export function getLinkSearchCached(
  linkDoctype: string,
  parentDoctype?: string | null,
  q = "",
  filtersKey = "",
  scopeKey = ""
): LinkSearchPayload | null {
  return getCached<LinkSearchPayload>(linkSearchCacheKey(linkDoctype, parentDoctype, q, filtersKey, scopeKey));
}

export function setLinkSearchCached(
  linkDoctype: string,
  parentDoctype: string | null | undefined,
  q: string,
  filtersKey: string,
  payload: LinkSearchPayload,
  ttlMs = LINK_OPTIONS_TTL_MS,
  scopeKey = ""
): void {
  setCached(linkSearchCacheKey(linkDoctype, parentDoctype, q, filtersKey, scopeKey), payload, ttlMs);
}

/** Seed link-search cache from SSR option lists so focus/typeahead avoids ERPNext. */
export function seedLinkSearchFromNames(
  linkDoctype: string,
  names: string[],
  parentDoctype?: string | null,
  scopeKey = ""
): void {
  if (!names.length) return;
  const payload: LinkSearchPayload = {
    results: names.map((value) => ({ value })),
  };
  setLinkSearchCached(linkDoctype, parentDoctype, "", "", payload, LINK_OPTIONS_TTL_MS, scopeKey);
}

export function getLinkOptionsListCached(
  userScope: string,
  linkDoctype: string,
  limit: number
): string[] | null {
  return getCached<string[]>(linkOptionsListCacheKey(userScope, linkDoctype, limit));
}

export function setLinkOptionsListCached(
  userScope: string,
  linkDoctype: string,
  limit: number,
  names: string[],
  ttlMs = LINK_OPTIONS_TTL_MS,
  parentDoctype?: string | null,
  scopeKey = ""
): void {
  setCached(linkOptionsListCacheKey(userScope, linkDoctype, limit), names, ttlMs);
  seedLinkSearchFromNames(linkDoctype, names, parentDoctype, scopeKey);
}

/**
 * Deduplicate concurrent link-search fetches for the same cache key.
 */
export function withLinkSearchInFlight(
  key: string,
  fetcher: () => Promise<LinkSearchPayload>
): Promise<LinkSearchPayload> {
  return withInFlight(key, LINK_OPTIONS_TTL_MS, fetcher);
}

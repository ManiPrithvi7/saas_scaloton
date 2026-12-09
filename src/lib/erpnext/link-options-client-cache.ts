"use client";

import type { LinkSearchPayload } from "@/lib/erpnext/link-options-cache";
import { linkSearchCacheKey, LINK_OPTIONS_TTL_MS } from "@/lib/erpnext/link-options-cache";

const clientCache = new Map<string, { expires: number; payload: LinkSearchPayload }>();
const inFlight = new Map<string, Promise<LinkSearchPayload>>();

export function getClientLinkSearchCached(
  linkDoctype: string,
  parentDoctype?: string | null,
  q = "",
  filtersKey = "",
  scopeKey = ""
): LinkSearchPayload | null {
  const key = linkSearchCacheKey(linkDoctype, parentDoctype, q, filtersKey, scopeKey);
  const hit = clientCache.get(key);
  if (!hit) return null;
  if (Date.now() > hit.expires) {
    clientCache.delete(key);
    return null;
  }
  return hit.payload;
}

export function setClientLinkSearchCached(
  linkDoctype: string,
  parentDoctype: string | null | undefined,
  q: string,
  filtersKey: string,
  payload: LinkSearchPayload,
  ttlMs = LINK_OPTIONS_TTL_MS,
  scopeKey = ""
): void {
  const key = linkSearchCacheKey(linkDoctype, parentDoctype, q, filtersKey, scopeKey);
  clientCache.set(key, { payload, expires: Date.now() + ttlMs });
}

export async function withClientLinkSearchInFlight(
  linkDoctype: string,
  parentDoctype: string | null | undefined,
  q: string,
  filtersKey: string,
  fetcher: () => Promise<LinkSearchPayload>,
  scopeKey = ""
): Promise<LinkSearchPayload> {
  const hit = getClientLinkSearchCached(linkDoctype, parentDoctype, q, filtersKey, scopeKey);
  if (hit) return hit;

  const key = linkSearchCacheKey(linkDoctype, parentDoctype, q, filtersKey, scopeKey);
  const pending = inFlight.get(key);
  if (pending) return pending;

  const work = fetcher()
    .then((payload) => {
      setClientLinkSearchCached(linkDoctype, parentDoctype, q, filtersKey, payload, LINK_OPTIONS_TTL_MS, scopeKey);
      inFlight.delete(key);
      return payload;
    })
    .catch((err) => {
      inFlight.delete(key);
      throw err;
    });

  inFlight.set(key, work);
  return work;
}

/** Seed browser cache from SSR field options passed as props. */
export function seedClientLinkOptionsFromNames(
  linkDoctype: string,
  names: string[],
  parentDoctype?: string | null,
  scopeKey = ""
): void {
  if (!names.length) return;
  setClientLinkSearchCached(linkDoctype, parentDoctype, "", "", {
    results: names.map((value) => ({ value })),
  }, LINK_OPTIONS_TTL_MS, scopeKey);
}

/**
 * URL slug utilities for dynamic dashboard routing.
 */

/** `reserves` is a static dashboard route, so no module or entity may claim it. */
const RESERVED_SLUGS = new Set(["new", "other", "reserves"]);

/** ERPNext module field → dashboard URL segment */
export const MODULE_ERP_TO_SLUG: Record<string, string> = {
  Selling: "sales",
  Sales: "sales",
  Buying: "buying",
  Stock: "stock",
  CRM: "crm",
  Accounts: "accounts",
};

export function doctypeToSlug(name: string): string {
  return name
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
}

export function moduleToSlug(erpModule: string): string {
  return MODULE_ERP_TO_SLUG[erpModule] ?? doctypeToSlug(erpModule);
}

export function shortHash(name: string): string {
  let h = 0;
  for (let i = 0; i < name.length; i++) {
    h = (Math.imul(31, h) + name.charCodeAt(i)) | 0;
  }
  return Math.abs(h).toString(36).slice(0, 4);
}

/**
 * Assign a unique slug; uses preferred slug when provided (core DocTypes).
 */
export function assignSlug(name: string, existing: Set<string>, preferred?: string): string {
  let slug = preferred ?? doctypeToSlug(name);
  if (RESERVED_SLUGS.has(slug)) {
    slug = `${slug}-${shortHash(name)}`;
  }
  if (existing.has(slug)) {
    slug = `${slug}-${shortHash(name)}`;
  }
  existing.add(slug);
  return slug;
}

export function isReservedSlug(slug: string): boolean {
  return RESERVED_SLUGS.has(slug);
}

export function buildDocHref(
  moduleSlug: string,
  doctypeSlug: string,
  segment?: "new" | string
): string {
  const base = `/dashboard/${moduleSlug}/${doctypeSlug}`;
  if (segment === "new") return `${base}/new`;
  if (segment) return `${base}/${encodeURIComponent(segment)}`;
  return base;
}

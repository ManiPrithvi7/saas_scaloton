import type { Session } from "next-auth";
import type { ListFilterValue } from "@/lib/erpnext/client-factory";
import { orgIdFromSession } from "@/lib/settings/org-context";

/**
 * Standard ERPNext doctypes that carry a `company` field. An organization is
 * mapped to exactly one company name (org settings, defaulting to the org name),
 * so this is the row-level boundary on a shared ERP site.
 *
 * Global masters (Item, Customer, Supplier, UOM, Currency, Price List) are not
 * in this set: they are shared across companies in ERPNext, and pretending
 * otherwise would reject legitimate reads.
 */
export const COMPANY_SCOPED_DOCTYPES = new Set<string>([
  "Company",
  "Account",
  "Cost Center",
  "Bank Account",
  "Warehouse",
  "Sales Invoice",
  "Sales Order",
  "Delivery Note",
  "Quotation",
  "Opportunity",
  "Purchase Invoice",
  "Purchase Order",
  "Purchase Receipt",
  "Material Request",
  "Payment Entry",
  "Journal Entry",
  "Stock Entry",
  // Extension-owned: each row carries its company, so a second org cannot read a
  // pool, release or operation it does not own even through a generic document path.
  "Reserve Settings",
  "Reserve Pool",
  "Reserve Release",
  "Reserve Operation",
  "Reserve Outbox",
]);

export function isCompanyScoped(doctype: string): boolean {
  return COMPANY_SCOPED_DOCTYPES.has(doctype);
}

/**
 * Masters that carry no `company` column and no per-user narrowing on this site,
 * so one cached list is genuinely the same list for every member of the org.
 *
 * This is an allowlist rather than a denylist for one reason: an org-grained
 * entry is fetched with whoever arrived first and then served to the whole org,
 * so a DocType that ever gains a User Permission or an `if_owner` rule must
 * *not* be here. Anything absent falls back to a per-user entry inside the same
 * org — more fetches, no over-disclosure.
 */
export const ORG_SHARED_LOOKUP_DOCTYPES = new Set<string>([
  "Item",
  "Customer",
  "Supplier",
  "UOM",
  "Currency",
  "Price List",
  "Company",
]);

export function isOrgSharedLookup(doctype: string): boolean {
  return ORG_SHARED_LOOKUP_DOCTYPES.has(doctype.trim());
}

/**
 * Grain for a *data* cache. Organizational where the rows are organizational,
 * per-user within the org everywhere else.
 */
export function dataCacheScope(session: Session, doctype: string): string {
  const orgScope = orgCacheScopeForSession(session);
  if (isOrgSharedLookup(doctype)) return orgScope;
  const userId = session.user?.id ?? session.user?.email;
  return userId ? `${orgScope}:u:${encodeURIComponent(userId)}` : orgScope;
}

/**
 * Cache scope for organizational data. A signup creates a business and the owner
 * invites members into it, so one org maps to exactly one company and schema,
 * catalog and lookup lists are identical for every member of it. Caching those on
 * the user would rebuild per person for no isolation gain.
 *
 * The permission matrix is deliberately not covered here: roles differ between
 * the owner, a manager and an invited member inside the same org.
 */
export function orgCacheScopeForSession(session: Session): string {
  return `o:${encodeURIComponent(orgIdFromSession(session) ?? "org_default")}`;
}

export async function orgCompanyForSession(session: Session): Promise<string | null> {
  const orgId = orgIdFromSession(session);
  if (!orgId) return null;
  // Dynamic import keeps the pure helpers below usable without a database module.
  const { getOrgErpSettings } = await import("@/lib/settings/erp-setup");
  const settings = await getOrgErpSettings(orgId);
  return settings.companyName?.trim() || null;
}

function scopeField(doctype: string): "name" | "company" {
  return doctype === "Company" ? "name" : "company";
}

/** Forces a company scope onto list filters, replacing any client-supplied one. */
export function appendCompanyScopeFilter(
  doctype: string,
  filters: ListFilterValue[][] | undefined,
  company: string | null
): ListFilterValue[][] | undefined {
  if (!company || !isCompanyScoped(doctype)) return filters;
  const field = scopeField(doctype);
  const base = (filters ?? []).filter((f) => !(Array.isArray(f) && f[0] === field));
  return [...base, [field, "=", company]];
}

export function docCompany(doc: unknown): string | null {
  const value = (doc as { company?: unknown } | null)?.company;
  return typeof value === "string" && value.trim() ? value.trim() : null;
}

/**
 * False means "do not reveal this record": callers answer 404, not 403, so an
 * organization cannot probe which names exist in another company.
 */
export function docInCompanyScope(doctype: string, doc: unknown, company: string | null): boolean {
  if (!company || !isCompanyScoped(doctype)) return true;
  if (doctype === "Company") {
    const name = (doc as { name?: unknown } | null)?.name;
    return typeof name === "string" && name === company;
  }
  return docCompany(doc) === company;
}

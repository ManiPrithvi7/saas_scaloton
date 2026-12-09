import type { Session } from "next-auth";
import { hasPermission } from "@/lib/auth/permissions";
import { CORE_DOCTYPE_SET, LOOKUP_HELPER_SET } from "@/lib/erpnext/core-doc-routes";
import { getCached, setCached } from "@/lib/erpnext/cache";
import { fetchDoctypeMetaForSession } from "@/lib/erpnext/client";
import {
  assertPermittedDoctypeForSession,
  type DoctypeGuardResult,
} from "@/lib/erpnext/permitted-doctypes";
import {
  getModuleRegistryForSession,
  isDoctypePermitted,
} from "@/lib/erpnext/module-registry";
import { validateDoctypeParam } from "@/lib/erpnext/validate-params";
import { getTeamMemberForSession } from "@/lib/team/api-auth";
import { orgRoleFromSession } from "@/lib/settings/org-context";
import { normalizeDoctypeMeta, type DocField } from "@/types/erpnext-meta";

const SEED_DOCTYPES = new Set([
  "Customer",
  "Quotation",
  "Sales Order",
  "Delivery Note",
  "Sales Invoice",
  "Supplier",
  "Material Request",
  "Purchase Order",
  "Purchase Receipt",
  "Item",
  "Warehouse",
  "Stock Entry",
  "Lead",
  "Opportunity",
  "Company",
  "Currency",
  "UOM",
  "Price List",
  "Account",
  "Journal Entry",
  "Payment Entry",
  "Purchase Invoice",
  "Bank",
  "Bank Account",
]);

export const EMPTY_DOCTYPE_META = { fields: [] as DocField[] };

/** Child DocType names declared on Table fields in parent meta. */
export function collectChildTableTargets(fields: DocField[]): Set<string> {
  const targets = new Set<string>();
  for (const field of fields) {
    if (field.fieldtype !== "Table") continue;
    const child = (field.options ?? "").split("\n")[0]?.trim();
    if (child) targets.add(child);
  }
  return targets;
}

async function getChildTableTargetsForParent(session: Session, parentDoctype: string): Promise<Set<string>> {
  const cacheKey = `meta-child-tables:${parentDoctype}`;
  const cached = getCached<string[]>(cacheKey);
  if (cached) return new Set(cached);

  const raw = await fetchDoctypeMetaForSession(session, parentDoctype);
  const meta = normalizeDoctypeMeta(raw);
  const targets = [...collectChildTableTargets(meta.fields)];
  setCached(cacheKey, targets, 24 * 60 * 60 * 1000);
  return new Set(targets);
}

async function resolveOrgRole(session: Session): Promise<string | null> {
  const fromSession = orgRoleFromSession(session);
  if (fromSession) return fromSession;
  const member = await getTeamMemberForSession(session);
  return member?.role ?? null;
}

/**
 * Access rules for loading DocType field meta (schema only):
 * - Lookup helpers: any authenticated user
 * - org_admin + core DocType: allowed (settings UI configuration)
 * - Child table DocTypes declared on a permitted parent form
 * - Everyone else: registry allowlist + ERPNext read permission
 */
export async function assertDoctypeMetaAccess(
  session: Session,
  doctype: string | null | undefined,
  parentDoctype?: string | null
): Promise<DoctypeGuardResult> {
  const dt = validateDoctypeParam(doctype);
  if (!dt.ok) return { ok: false, status: dt.status, error: dt.error };

  if (LOOKUP_HELPER_SET.has(dt.doctype)) {
    return { ok: true, doctype: dt.doctype };
  }

  const orgRole = await resolveOrgRole(session);
  const isOrgAdmin = orgRole === "org_admin";

  if (isOrgAdmin && CORE_DOCTYPE_SET.has(dt.doctype)) {
    return { ok: true, doctype: dt.doctype };
  }

  try {
    const registry = await getModuleRegistryForSession(session);
    if (isDoctypePermitted(registry, dt.doctype)) {
      const userId = session.user?.id ?? session.user?.email ?? "anonymous";
      const canRead = await hasPermission(userId, dt.doctype, "read");
      if (!canRead) {
        return {
          ok: false,
          status: 403,
          error: `No read permission for ${dt.doctype}`,
        };
      }
      return { ok: true, doctype: dt.doctype };
    }
  } catch {
    // fall through to dev seed allowlist
  }

  if (process.env.NODE_ENV === "development" && SEED_DOCTYPES.has(dt.doctype)) {
    return { ok: true, doctype: dt.doctype };
  }

  const parent = parentDoctype?.trim();
  if (parent) {
    const parentCheck = await assertPermittedDoctypeForSession(session, parent);
    if (parentCheck.ok) {
      try {
        const targets = await getChildTableTargetsForParent(session, parent);
        if (targets.has(dt.doctype)) {
          return { ok: true, doctype: dt.doctype };
        }
      } catch {
        // fall through
      }
    }
  }

  return { ok: false, status: 403, error: `Doctype not permitted: ${dt.doctype}` };
}

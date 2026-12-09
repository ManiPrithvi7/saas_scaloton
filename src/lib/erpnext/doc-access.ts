import type { ERPNextClientInstance } from "@/lib/erpnext/client";
import { docInCompanyScope, isCompanyScoped } from "@/lib/erpnext/org-scope";

export type DocAccessResult = { ok: true } | { ok: false; status: number; error: string };

/**
 * Doc-level permission plus organization scope, evaluated before a sensitive
 * read/export. `hasPermission` runs in Frappe as the caller's own principal; the
 * company check is the row-level boundary the shared ERP site does not provide.
 */
export async function checkDocumentAccess(
  client: ERPNextClientInstance,
  params: { doctype: string; name: string; perm: string; company: string | null }
): Promise<DocAccessResult> {
  const allowed = await client.hasPermission(params.doctype, params.name, params.perm);
  if (!allowed) return { ok: false, status: 403, error: "Permission denied" };

  if (isCompanyScoped(params.doctype) && params.company) {
    let doc: unknown;
    try {
      doc = await client.get(params.doctype, params.name);
    } catch {
      return { ok: false, status: 404, error: `${params.doctype} not found` };
    }
    if (!docInCompanyScope(params.doctype, doc, params.company)) {
      return { ok: false, status: 404, error: `${params.doctype} not found` };
    }
  }

  return { ok: true };
}

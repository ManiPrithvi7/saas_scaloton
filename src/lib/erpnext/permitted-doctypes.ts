import type { Session } from "next-auth";
import { LOOKUP_HELPER_SET } from "@/lib/erpnext/core-doc-routes";
import { MissingErpnextCredentialsError } from "@/lib/erpnext/client-factory";
import { SecretDecryptError } from "@/lib/users/crypto";
import {
  getModuleRegistryForSession,
  isDoctypePermitted,
} from "@/lib/erpnext/module-registry";

/** Dev fallback when registry is unavailable */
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

export type DoctypeGuardResult =
  | { ok: true; doctype: string }
  | { ok: false; status: number; error: string };

/**
 * Registry-based allowlist — primary guard for BFF routes.
 */
export async function assertPermittedDoctypeForSession(
  session: Session,
  doctype: string | null | undefined
): Promise<DoctypeGuardResult> {
  if (!doctype || typeof doctype !== "string") {
    return { ok: false, status: 400, error: "Missing doctype" };
  }

  if (LOOKUP_HELPER_SET.has(doctype)) {
    return { ok: true, doctype };
  }

  try {
    const registry = await getModuleRegistryForSession(session);
    if (isDoctypePermitted(registry, doctype)) {
      return { ok: true, doctype };
    }
    // A degraded registry only proves the doctype is not in the 20-entry seed; it
    // never proved Frappe denied it. Denying here is how an outage gets
    // triaged as a permissions bug.
    if (registry.degraded) {
      return {
        ok: false,
        status: 503,
        error: `Cannot confirm access to ${doctype}: ERPNext permissions were unreachable`,
      };
    }
  } catch (err) {
    // Identity failures are not an outage. Degrading them to the seed allowlist
    // (or to the dev fallback) would let an unprovisioned user past the gate.
    if (err instanceof MissingErpnextCredentialsError || err instanceof SecretDecryptError) {
      return { ok: false, status: err.status, error: err.message };
    }
    // fall through to seed allowlist
  }

  if (process.env.NODE_ENV === "development" && SEED_DOCTYPES.has(doctype)) {
    return { ok: true, doctype };
  }

  return { ok: false, status: 403, error: `Doctype not permitted: ${doctype}` };
}

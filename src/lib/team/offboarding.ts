import type { Session } from "next-auth";
import ERPNextClient from "@/lib/erpnext/client-factory";
import { getERPNextClientForSession, type ERPNextClientInstance } from "@/lib/erpnext/client";
import { fetchSettings, postSetUserEntitlements } from "@/lib/reserves/client";
import { isPostgresStoreEnabled, prisma } from "@/lib/users/db";

/**
 * Company-scoped offboarding (ADR-0001 D8).
 *
 * Order is deliberate: revoke reserve authority, then delete the Company
 * `User Permission` so the identity can no longer see the tenant's records. A
 * global `User.enabled = 0` happens only when this was the user's last active
 * organization.
 *
 * Every ERP step is best-effort. The local membership is the thing the caller
 * asked to end, and an unreachable ERPNext must not leave it active.
 */

export type OffboardResult = {
  entitlementsCleared: boolean;
  userPermissionsRemoved: number;
  globallyDisabled: boolean;
  remainingActiveOrgs: number;
  warnings: string[];
};

const INACTIVE_FLAGS = {
  is_hod: false,
  is_operator: false,
  is_receiver: false,
  is_reserve_admin: false,
  active: false,
} as const;

function warn(warnings: string[], message: string) {
  warnings.push(message);
  console.warn(`[offboarding] ${message}`);
}

async function clearReserveEntitlements(params: {
  session: Session;
  company: string;
  erpUser: string;
  warnings: string[];
}): Promise<boolean> {
  let client: ERPNextClientInstance;
  try {
    // Caller-bound, exactly like the settings screen: the controller must audit the
    // tenant admin who removed the member, not the service account.
    client = await getERPNextClientForSession(params.session);
  } catch (err) {
    warn(
      params.warnings,
      `caller ERP client unavailable; reserve entitlements were not cleared (${err instanceof Error ? err.message : String(err)})`
    );
    return false;
  }

  let revision: number | null;
  let exists: boolean;
  try {
    const current = await fetchSettings(client, params.company);
    revision = current.revision;
    exists = current.data.memberships.some((row) => {
      if (row.erpUser !== params.erpUser) return false;
      return (
        row.active ||
        row.isHod ||
        row.isOperator ||
        row.isReceiver ||
        row.isReserveAdmin
      );
    });
  } catch (err) {
    warn(
      params.warnings,
      `reserve settings unreadable; entitlements were not cleared (${err instanceof Error ? err.message : String(err)})`
    );
    return false;
  }

  if (!exists) return true;

  try {
    await postSetUserEntitlements(client, {
      company: params.company,
      erp_user: params.erpUser,
      flags: { ...INACTIVE_FLAGS },
      expected_revision: revision,
      operation_key: `offboard-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`,
    });
    return true;
  } catch (err) {
    warn(
      params.warnings,
      `reserve entitlement revoke failed (${err instanceof Error ? err.message : String(err)})`
    );
    return false;
  }
}

async function removeCompanyUserPermissions(
  erpUser: string,
  company: string,
  warnings: string[]
): Promise<number> {
  let rows: { name?: string }[];
  try {
    const { data } = await ERPNextClient.list<{ name?: string }>("User Permission", {
      fields: ["name"],
      filters: [
        ["user", "=", erpUser],
        ["allow", "=", "Company"],
        ["for_value", "=", company],
      ],
      limit_page_length: 100,
    });
    rows = data;
  } catch (err) {
    warn(
      warnings,
      `User Permission lookup failed (${err instanceof Error ? err.message : String(err)})`
    );
    return 0;
  }

  let removed = 0;
  for (const row of rows) {
    if (!row.name) continue;
    try {
      await ERPNextClient.delete("User Permission", row.name);
      removed += 1;
    } catch (err) {
      warn(
        warnings,
        `could not delete User Permission ${row.name} (${err instanceof Error ? err.message : String(err)})`
      );
    }
  }
  return removed;
}

export async function offboardCompanyUser(params: {
  session: Session;
  orgId: string;
  userId: string;
  erpUser: string | null;
  company: string | null;
}): Promise<OffboardResult> {
  const warnings: string[] = [];
  const result: OffboardResult = {
    entitlementsCleared: false,
    userPermissionsRemoved: 0,
    globallyDisabled: false,
    remainingActiveOrgs: 0,
    warnings,
  };

  const erpUser = params.erpUser?.trim() ?? "";
  const company = params.company?.trim() ?? "";

  if (erpUser && company) {
    result.entitlementsCleared = await clearReserveEntitlements({
      session: params.session,
      company,
      erpUser,
      warnings,
    });
    result.userPermissionsRemoved = await removeCompanyUserPermissions(
      erpUser,
      company,
      warnings
    );
  }

  if (!isPostgresStoreEnabled()) return result;

  // "Active organization" includes a pending invite: the identity may still
  // activate later, so disabling the global ERP user now would be premature.
  result.remainingActiveOrgs = await prisma.teamMember.count({
    where: {
      userId: params.userId,
      orgId: { not: params.orgId },
      status: { in: ["active", "pending"] },
    },
  });

  if (erpUser && result.remainingActiveOrgs === 0) {
    try {
      // Disabling the User invalidates both desk login and API-key calls; rotating
      // the keys themselves adds nothing while the identity is disabled.
      await ERPNextClient.update("User", erpUser, { enabled: 0 });
      result.globallyDisabled = true;
    } catch (err) {
      warn(
        warnings,
        `global ERP user disable failed (${err instanceof Error ? err.message : String(err)})`
      );
    }
  }

  return result;
}

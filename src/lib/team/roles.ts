export type OrgRole = "org_admin" | "manager" | "member";

/** @deprecated use OrgRole */
export type TeamRole = OrgRole;

export const ORG_ROLES: OrgRole[] = ["org_admin", "manager", "member"];

/** @deprecated use ORG_ROLES */
export const TEAM_ROLES = ORG_ROLES;

const ROLE_RANK: Record<OrgRole, number> = {
  org_admin: 3,
  manager: 2,
  member: 1,
};

const LEGACY_ROLE_MAP: Record<string, OrgRole> = {
  Admin: "org_admin",
  Manager: "manager",
  User: "member",
  org_admin: "org_admin",
  manager: "manager",
  member: "member",
};

export function normalizeOrgRole(value: string): OrgRole | null {
  return LEGACY_ROLE_MAP[value] ?? null;
}

export function isOrgRole(value: string): value is OrgRole {
  return ORG_ROLES.includes(value as OrgRole);
}

/** @deprecated use isOrgRole */
export function isTeamRole(value: string): value is OrgRole {
  return isOrgRole(value) || normalizeOrgRole(value) !== null;
}

export function canManageMember(actorRole: OrgRole, targetRole: OrgRole): boolean {
  return ROLE_RANK[actorRole] > ROLE_RANK[targetRole];
}

export function canManageRole(actorRole: OrgRole, newRole: OrgRole): boolean {
  if (actorRole === "org_admin") return true;
  if (actorRole === "manager") return newRole === "member" || newRole === "manager";
  return false;
}

export function isOrgAdminOrManager(role: OrgRole | string | undefined): boolean {
  const normalized = role ? normalizeOrgRole(role) ?? (isOrgRole(role) ? role : null) : null;
  return normalized === "org_admin" || normalized === "manager";
}

/** @deprecated use isOrgAdminOrManager */
export function isTeamAdminOrManager(role: OrgRole | string | undefined): boolean {
  return isOrgAdminOrManager(role);
}

/**
 * Roles FlowOS is allowed to add or remove when it synchronizes an ERPNext user.
 * Anything outside this list is treated as externally managed and preserved.
 *
 * `System Manager` is deliberately absent: it is the Platform Admin identity's
 * role and must never be granted by tenant role mapping or stripped by a tenant
 * role change. Removing a legacy tenant `System Manager` is a migration step, not
 * a side effect of `syncErpnextUserRoles`.
 */
export const FLOW_MANAGED_ERP_ROLES = [
  "Company Admin",
  "Sales Master Manager",
  "Purchase Master Manager",
  "Stock Manager",
  "Accounts Manager",
  "Sales Manager",
  "Purchase Manager",
  "Sales User",
  "Purchase User",
  "Stock User",
  "Accounts User",
] as const;

const MANAGED_ERP_ROLE_SET = new Set<string>(FLOW_MANAGED_ERP_ROLES);

export function mapFlowRoleToErpnextRoles(role: OrgRole): { role: string }[] {
  switch (role) {
    case "org_admin":
      // Company Admin is the scoped tenant-admin profile. It intentionally has no
      // `System Manager`: publishing custom DocTypes/Workflows is a Platform Admin
      // operation, and a tenant role that can manage users/permissions would defeat
      // company isolation.
      return [
        { role: "Company Admin" },
        { role: "Sales Master Manager" },
        { role: "Purchase Master Manager" },
        { role: "Stock Manager" },
        { role: "Accounts Manager" },
      ];
    case "manager":
      return [
        { role: "Sales Manager" },
        { role: "Purchase Manager" },
        { role: "Stock Manager" },
        { role: "Accounts Manager" },
      ];
    case "member":
    default:
      return [
        { role: "Sales User" },
        { role: "Purchase User" },
        { role: "Stock User" },
        { role: "Accounts User" },
      ];
  }
}

export type ManagedRoleDiff = {
  /** The complete role set to persist on the user. */
  next: string[];
  added: string[];
  removed: string[];
};

function uniqueNonEmpty(values: string[]): string[] {
  return Array.from(
    new Set(values.map((value) => value.trim()).filter((value) => value.length > 0))
  );
}

/**
 * Computes the next role set for an ERPNext user.
 *
 * Managed roles that are no longer desired are removed; roles FlowOS does not
 * manage (for example `System Manager`, `All`, or a customer-specific role) are
 * always preserved. This replaces the old append-only behavior, which could leave
 * a downgraded user holding roles they no longer should.
 */
export function computeManagedRoleDiff(
  currentRoles: string[],
  desiredRoles: string[]
): ManagedRoleDiff {
  const current = uniqueNonEmpty(currentRoles);
  const desired = uniqueNonEmpty(desiredRoles);
  const desiredSet = new Set(desired);

  const preserved = current.filter((role) => !MANAGED_ERP_ROLE_SET.has(role));
  const next = uniqueNonEmpty([...preserved, ...desired]);

  return {
    next,
    added: desired.filter((role) => !current.includes(role)),
    removed: current.filter(
      (role) => MANAGED_ERP_ROLE_SET.has(role) && !desiredSet.has(role)
    ),
  };
}

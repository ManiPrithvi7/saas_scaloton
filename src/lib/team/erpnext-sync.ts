import { randomBytes } from "node:crypto";
import axios from "axios";
import ERPNextClient from "@/lib/erpnext/client-factory";
import { generateErpnextApiKeys } from "@/lib/auth/erpnext-login";
import type { OrgRole, TeamRole } from "@/lib/team/roles";
import { computeManagedRoleDiff, mapFlowRoleToErpnextRoles } from "@/lib/team/roles";
import { upsertUser } from "@/lib/users/store";

function normalizeEmail(email: string): string {
  return email.trim().toLowerCase();
}

function isDuplicateUserError(err: unknown): boolean {
  if (!axios.isAxiosError(err)) return false;
  const status = err.response?.status;
  if (status === 409) return true;
  const body = err.response?.data as {
    message?: string;
    errors?: { type?: string }[];
  };
  if (typeof body?.message === "string" && body.message.toLowerCase().includes("already exists")) {
    return true;
  }
  return body?.errors?.some((e) => e.type === "DuplicateEntryError") ?? false;
}

let managedRolesReady: Promise<void> | null = null;

/** The only FlowOS-mapped role that is not part of a stock ERPNext install. */
const CUSTOM_MANAGED_ROLE = "Company Admin";

async function ensureErpRole(role: string): Promise<void> {
  try {
    await ERPNextClient.get("Role", role);
    return;
  } catch (err) {
    if (!axios.isAxiosError(err) || err.response?.status !== 404) throw err;
  }

  try {
    await ERPNextClient.create("Role", { role_name: role, desk_access: 1 });
  } catch (err) {
    // Another request created it between the lookup and the create.
    if (!isDuplicateUserError(err)) throw err;
  }
}

/**
 * Ensures the custom tenant-admin role exists before a User references it. The
 * service identity owns this; tenants never create roles themselves.
 */
export async function ensureManagedErpRoles(): Promise<void> {
  if (!managedRolesReady) {
    managedRolesReady = ensureErpRole(CUSTOM_MANAGED_ROLE).catch((err) => {
      managedRolesReady = null;
      throw err;
    });
  }
  return managedRolesReady;
}

type RoleRow = { role?: string };

async function currentUserRoles(erpnextUserId: string): Promise<string[]> {
  const current = await ERPNextClient.get<{ roles?: RoleRow[] }>("User", erpnextUserId);
  return (current?.roles ?? [])
    .map((r) => String(r?.role ?? ""))
    .filter((role) => role.length > 0);
}

export async function createERPNextUser(params: {
  /** FlowOS user id (stored locally; not used as ERPNext User.name) */
  userId: string;
  name: string;
  email: string;
  password: string;
  role: TeamRole;
}): Promise<{ erpnextUserId: string; roles: string[] }> {
  await ensureManagedErpRoles();
  const roles = mapFlowRoleToErpnextRoles(params.role);
  const desired = roles.map((r) => r.role);
  const email = normalizeEmail(params.email);
  const payload = {
    email,
    first_name: params.name,
    new_password: params.password,
    send_welcome_email: 0,
    roles,
  };

  // ERPNext v2 validates User.name as an email — never pass FlowOS ids like user-* or usr_*.
  try {
    const created = await ERPNextClient.create<{ name?: string }>("User", payload);
    return {
      erpnextUserId: created?.name ?? email,
      roles: desired,
    };
  } catch (err) {
    if (!isDuplicateUserError(err)) throw err;
    // The user already exists. Replace only managed roles; an ERP user may hold
    // roles (including System Manager) that FlowOS must not silently erase.
    const diff = computeManagedRoleDiff(await currentUserRoles(email), desired);
    await ERPNextClient.update("User", email, {
      ...payload,
      roles: diff.next.map((role) => ({ role })),
    });
    return {
      erpnextUserId: email,
      roles: diff.next,
    };
  }
}

export async function updateERPNextUserPassword(
  erpnextUserId: string,
  password: string
): Promise<void> {
  await ERPNextClient.update("User", erpnextUserId, {
    new_password: password,
  });
}

/**
 * Aligns the ERPNext user's roles with the SaaS role.
 *
 * This is a diff, not an append: moving `org_admin -> manager -> member` removes
 * the managed roles that are no longer desired. Roles FlowOS does not manage are
 * preserved, and `System Manager` is never added or removed here. Returns the
 * complete persisted role set so the caller can cache what actually changed.
 */
export async function syncErpnextUserRoles(
  erpnextUserId: string,
  role: OrgRole
): Promise<string[]> {
  await ensureManagedErpRoles();
  const desired = mapFlowRoleToErpnextRoles(role).map((r) => r.role);
  const currentRoles = await currentUserRoles(erpnextUserId);
  const diff = computeManagedRoleDiff(currentRoles, desired);

  if (diff.added.length > 0 || diff.removed.length > 0) {
    await ERPNextClient.update("User", erpnextUserId, {
      roles: diff.next.map((value) => ({ role: value })),
    });
  }

  return diff.next;
}

export async function provisionErpnextApiKeys(flowUserId: string, erpnextUserId: string) {
  const serviceKey = process.env.ERNEXT_API_KEY ?? "";
  const serviceSecret = process.env.ERNEXT_API_SECRET ?? "";
  if (!serviceKey || !serviceSecret) return null;

  const keys = await generateErpnextApiKeys(erpnextUserId, {
    apiKey: serviceKey,
    apiSecret: serviceSecret,
  });
  if (!keys) return null;

  const { storeErpnextApiSecret } = await import("@/lib/users/store");
  await storeErpnextApiSecret(flowUserId, keys.apiKey, keys.apiSecret);
  return keys;
}

export type ErpIdentityStatus = "created" | "aligned" | "keys_failed" | "failed";

export type ErpIdentityResult = {
  flowUserId: string;
  email: string;
  erpnextUserId: string | null;
  status: ErpIdentityStatus;
  roles: string[];
  error?: string;
};

/** A 404 is "no such user"; anything else is an outage and must not read as one. */
async function findErpnextUser(email: string) {
  try {
    return await ERPNextClient.get<{ name: string; full_name?: string }>("User", email);
  } catch (err) {
    if (axios.isAxiosError(err) && err.response?.status === 404) return null;
    throw err;
  }
}

/**
 * Give a member an ERPNext identity they can be read as: the User row exists, its
 * roles match the SaaS role, and API key material is stored against the flow user.
 * The registry resolves credentials from Postgres by flow user id, so without the
 * stored pair the account has no ERP identity no matter what its session claims.
 */
export async function ensureErpnextIdentityForMember(params: {
  flowUserId: string;
  email: string;
  name: string;
  role: OrgRole;
}): Promise<ErpIdentityResult> {
  const email = normalizeEmail(params.email);
  const partial = { flowUserId: params.flowUserId, email };

  try {
    const existing = await findErpnextUser(email);
    const erpnextUserId = existing?.name ?? email;
    let roles: string[];

    if (existing) {
      // An existing ERP user keeps its own password. SaaS login verifies against the
      // Postgres hash and every data call uses API keys, so rotating it here would
      // only lock out someone who signs into the ERP site directly.
      roles = await syncErpnextUserRoles(erpnextUserId, params.role);
    } else {
      // The suffix guarantees the complexity the site policy asks for; nobody types
      // this password, and the next real login syncs it to the SaaS one.
      const created = await createERPNextUser({
        userId: params.flowUserId,
        name: params.name,
        email,
        password: `${randomBytes(18).toString("base64url")}?aA1`,
        role: params.role,
      });
      roles = created.roles;
    }

    await upsertUser({
      id: params.flowUserId,
      email,
      name: params.name,
      erpnextUserId,
      erpnextRoles: roles,
    });

    const keys = await provisionErpnextApiKeys(params.flowUserId, erpnextUserId);
    return {
      ...partial,
      erpnextUserId,
      roles,
      status: keys ? (existing ? "aligned" : "created") : "keys_failed",
      ...(keys ? {} : { error: "generate_keys returned no key material" }),
    };
  } catch (err) {
    return {
      ...partial,
      erpnextUserId: null,
      roles: [],
      status: "failed",
      error: err instanceof Error ? err.message : String(err),
    };
  }
}

type ErpnextUserRow = { name?: string; email?: string; full_name?: string };

export async function listERPNextUsers(): Promise<ErpnextUserRow[]> {
  const { data } = await ERPNextClient.list<ErpnextUserRow>("User", {
    fields: ["name", "email", "full_name"],
    filters: [
      ["enabled", "=", 1],
      ["name", "!=", "Guest"],
      ["name", "!=", "Administrator"],
    ],
    limit_page_length: 500,
  });
  return data;
}

export type CompanyErpUser = {
  /** ERPNext User.name — the identity reserve entitlements are keyed by. */
  name: string;
  email: string | null;
  fullName: string | null;
};

type UserPermissionRow = { user?: string };

/**
 * The only user list a tenant may see in the reserve picker.
 *
 * It is rooted in `User Permission(allow="Company", for_value=<company>)`, so a
 * shared ERP site cannot leak another tenant's identities. This deliberately does
 * not call `listERPNextUsers()`, which is global.
 */
export async function listCompanyErpUsers(company: string): Promise<CompanyErpUser[]> {
  const companyName = company.trim();
  if (!companyName) return [];

  const permissions: UserPermissionRow[] = [];
  for (let start = 0; ; start += 500) {
    const { data } = await ERPNextClient.list<UserPermissionRow>("User Permission", {
      fields: ["user"],
      filters: [
        ["allow", "=", "Company"],
        ["for_value", "=", companyName],
      ],
      limit_page_length: 500,
      limit_start: start,
    });
    permissions.push(...data);
    if (data.length < 500) break;
  }

  const names = Array.from(
    new Set(
      permissions
        .map((row) => String(row.user ?? "").trim())
        .filter((name) => name.length > 0)
    )
  );
  if (names.length === 0) return [];

  // A company can exceed what one `in` filter can carry in a URL; chunk it.
  const users: (ErpnextUserRow & { enabled?: number })[] = [];
  for (let index = 0; index < names.length; index += 100) {
    const chunk = names.slice(index, index + 100);
    const { data } = await ERPNextClient.list<ErpnextUserRow & { enabled?: number }>("User", {
      fields: ["name", "email", "full_name", "enabled"],
      filters: [
        ["name", "in", chunk],
        ["enabled", "=", 1],
        ["name", "!=", "Guest"],
        ["name", "!=", "Administrator"],
      ],
      limit_page_length: 500,
    });
    users.push(...data);
  }

  const seen = new Set<string>();
  return users
    .map((user) => ({
      name: String(user.name ?? "").trim(),
      email: user.email?.trim() ?? null,
      fullName: user.full_name?.trim() ?? null,
    }))
    .filter((user) => {
      if (!user.name || seen.has(user.name)) return false;
      seen.add(user.name);
      return true;
    });
}

import { Prisma } from "@prisma/client";
import { isPostgresStoreEnabled, prisma } from "@/lib/users/db";
import { hashPassword } from "@/lib/users/password";
import { upsertUser } from "@/lib/users/store";
import { generateCredentials, generatePassword } from "@/lib/team/credentials";
import { sendCredentialsEmail } from "@/lib/team/credentials-email";
import {
  createERPNextUser,
  provisionErpnextApiKeys,
  syncErpnextUserRoles,
  updateERPNextUserPassword,
} from "@/lib/team/erpnext-sync";
import { parseModuleAccess } from "@/lib/team/module-access";
import { canManageRole, isOrgRole, normalizeOrgRole, type OrgRole } from "@/lib/team/roles";

function isMissingTeamTableError(err: unknown): boolean {
  return (
    err instanceof Prisma.PrismaClientKnownRequestError &&
    (err.code === "P2021" || err.code === "P2022")
  );
}

async function safeTeamQuery<T>(fn: () => Promise<T>, fallback: T): Promise<T> {
  try {
    return await fn();
  } catch (err) {
    if (isMissingTeamTableError(err)) return fallback;
    throw err;
  }
}

export type TeamMemberRecord = {
  id: string;
  orgId: string;
  userId: string;
  email: string;
  name: string;
  role: string;
  status: string;
  invitedBy: string | null;
  invitedAt: Date;
  activatedAt: Date | null;
  moduleAccess: unknown;
  erpnextUserId: string | null;
  createdAt: Date;
  updatedAt: Date;
};

function normalizeEmail(email: string): string {
  return email.trim().toLowerCase();
}

function toRecord(row: {
  id: string;
  orgId: string;
  userId: string;
  email: string;
  name: string;
  role: string;
  status: string;
  invitedBy: string | null;
  invitedAt: Date;
  activatedAt: Date | null;
  moduleAccess: unknown;
  erpnextUserId: string | null;
  createdAt: Date;
  updatedAt: Date;
}): TeamMemberRecord {
  return row;
}

export async function listTeamMembers(orgId: string): Promise<TeamMemberRecord[]> {
  if (!isPostgresStoreEnabled()) return [];
  return safeTeamQuery(async () => {
    const rows = await prisma.teamMember.findMany({
      where: { orgId },
      orderBy: [{ status: "asc" }, { createdAt: "desc" }],
    });
    return rows.map(toRecord);
  }, []);
}

export async function getTeamMemberById(id: string, orgId: string): Promise<TeamMemberRecord | null> {
  if (!isPostgresStoreEnabled()) return null;
  return safeTeamQuery(async () => {
    const row = await prisma.teamMember.findFirst({ where: { id, orgId } });
    return row ? toRecord(row) : null;
  }, null);
}

export async function getTeamMemberByUserId(
  userId: string,
  orgId: string
): Promise<TeamMemberRecord | null> {
  if (!isPostgresStoreEnabled()) return null;
  return safeTeamQuery(async () => {
    const row = await prisma.teamMember.findFirst({ where: { userId, orgId } });
    return row ? toRecord(row) : null;
  }, null);
}

export async function resolveMembershipForLogin(userId: string): Promise<TeamMemberRecord | null> {
  if (!isPostgresStoreEnabled()) return null;
  return safeTeamQuery(async () => {
    const rows = await prisma.teamMember.findMany({
      where: { userId, status: { not: "inactive" } },
      orderBy: { createdAt: "asc" },
    });
    if (rows.length === 0) return null;
    if (rows.length > 1) {
      console.error(
        `[auth] User ${userId} has ${rows.length} active memberships; org switching not supported`
      );
      return null;
    }
    return toRecord(rows[0]);
  }, null);
}

export async function inviteMember(params: {
  orgId: string;
  email: string;
  name: string;
  role: OrgRole;
  moduleAccess?: string[] | null;
  invitedBy: string;
  loginUrl: string;
}): Promise<{ memberId: string; userId: string }> {
  if (!isPostgresStoreEnabled()) {
    throw new Error("DATABASE_URL required for team management");
  }

  const email = normalizeEmail(params.email);
  const existingUser = await prisma.user.findUnique({ where: { email } });
  if (existingUser) {
    const existingMembership = await prisma.teamMember.findFirst({
      where: { userId: existingUser.id },
    });
    if (existingMembership) {
      throw new Error("A user with this email already belongs to an organization");
    }
    throw new Error("A user with this email already exists");
  }

  const existingMember = await prisma.teamMember.findFirst({
    where: { orgId: params.orgId, email },
  });
  if (existingMember) {
    throw new Error("This email is already invited");
  }

  const { userId, password } = generateCredentials();
  const passwordHash = await hashPassword(password);

  const erpResult = await createERPNextUser({
    userId,
    name: params.name.trim(),
    email,
    password,
    role: params.role,
  });

  await upsertUser({
    id: userId,
    email,
    name: params.name.trim(),
    passwordHash,
    erpnextUserId: erpResult.erpnextUserId,
    erpnextRoles: erpResult.roles,
  });

  await provisionErpnextApiKeys(userId, erpResult.erpnextUserId);

  const member = await prisma.teamMember.create({
    data: {
      orgId: params.orgId,
      userId,
      email,
      name: params.name.trim(),
      role: params.role,
      status: "pending",
      invitedBy: params.invitedBy,
      moduleAccess: params.moduleAccess === null ? Prisma.DbNull : params.moduleAccess ?? undefined,
      erpnextUserId: erpResult.erpnextUserId,
    },
  });

  await sendCredentialsEmail({
    email,
    name: params.name.trim(),
    userId,
    password,
    loginUrl: params.loginUrl,
  });

  return { memberId: member.id, userId };
}

export async function updateTeamMember(
  id: string,
  orgId: string,
  patch: {
    role?: OrgRole;
    status?: string;
    moduleAccess?: string[] | null;
  },
  actorRole: OrgRole
): Promise<TeamMemberRecord | null> {
  if (!isPostgresStoreEnabled()) return null;
  const existing = await getTeamMemberById(id, orgId);
  if (!existing) return null;

  if (patch.role && !canManageRole(actorRole, patch.role)) {
    throw new Error("Insufficient role to assign this role");
  }

  // Align the ERP identity before committing the local role. A downgrade must
  // remove managed roles (org_admin -> manager -> member), otherwise the local
  // row says "member" while ERPNext still grants the old authority.
  if (patch.role && patch.role !== existing.role && existing.erpnextUserId) {
    await syncErpnextUserRoles(existing.erpnextUserId, patch.role);
  }

  const row = await prisma.teamMember.update({
    where: { id },
    data: {
      ...(patch.role !== undefined ? { role: patch.role } : {}),
      ...(patch.status !== undefined ? { status: patch.status } : {}),
      ...(patch.moduleAccess !== undefined
        ? {
            moduleAccess:
              patch.moduleAccess === null ? Prisma.DbNull : patch.moduleAccess,
          }
        : {}),
    },
  });
  return toRecord(row);
}

export async function deactivateTeamMember(id: string, orgId: string): Promise<boolean> {
  if (!isPostgresStoreEnabled()) return false;
  const existing = await getTeamMemberById(id, orgId);
  if (!existing) return false;
  await prisma.teamMember.update({
    where: { id },
    data: { status: "inactive" },
  });
  return true;
}

export async function activateMemberOnLogin(userId: string): Promise<void> {
  if (!isPostgresStoreEnabled()) return;
  await safeTeamQuery(async () => {
    const members = await prisma.teamMember.findMany({ where: { userId, status: "pending" } });
    if (members.length === 0) return;
    if (members.length > 1) {
      console.error(`[auth] User ${userId} has multiple pending memberships`);
      return;
    }
    await prisma.teamMember.update({
      where: { id: members[0].id },
      data: { status: "active", activatedAt: new Date() },
    });
  }, undefined);
}

export async function manuallyActivateMember(id: string, orgId: string): Promise<TeamMemberRecord | null> {
  if (!isPostgresStoreEnabled()) return null;
  const existing = await getTeamMemberById(id, orgId);
  if (!existing) return null;
  const row = await prisma.teamMember.update({
    where: { id },
    data: { status: "active", activatedAt: new Date() },
  });
  return toRecord(row);
}

export async function resetMemberPassword(params: {
  id: string;
  orgId: string;
  loginUrl: string;
}): Promise<{ userId: string } | null> {
  if (!isPostgresStoreEnabled()) return null;
  const member = await getTeamMemberById(params.id, params.orgId);
  if (!member) return null;

  const password = generatePassword();
  const passwordHash = await hashPassword(password);

  await prisma.user.update({
    where: { id: member.userId },
    data: { passwordHash },
  });

  const erpnextUserId = member.erpnextUserId ?? member.userId;
  await updateERPNextUserPassword(erpnextUserId, password);

  await sendCredentialsEmail({
    email: member.email,
    name: member.name,
    userId: member.userId,
    password,
    loginUrl: params.loginUrl,
  });

  return { userId: member.userId };
}

export function validateInviteInput(body: {
  email?: string;
  name?: string;
  role?: string;
  moduleAccess?: unknown;
}): { email: string; name: string; role: OrgRole; moduleAccess: string[] | null } {
  const email = body.email?.trim();
  const name = body.name?.trim();
  if (!email) throw new Error("email is required");
  if (!name) throw new Error("name is required");
  const rawRole = body.role ?? "member";
  const role = normalizeOrgRole(rawRole);
  if (!role || !isOrgRole(role)) throw new Error("Invalid role");
  const moduleAccess = parseModuleAccess(body.moduleAccess);
  return { email, name, role, moduleAccess };
}

import { randomBytes } from "crypto";
import { Prisma } from "@prisma/client";
import { doctypeToSlug } from "@/lib/erpnext/slugs";
import { ensureTenantErpBootstrap } from "@/lib/settings/erp-setup";
import { isPostgresStoreEnabled, prisma } from "@/lib/users/db";

export function slugifyOrgName(name: string): string {
  const base = doctypeToSlug(name.trim()) || "org";
  return base.slice(0, 48);
}

export async function createUniqueOrgSlug(name: string): Promise<string> {
  const base = slugifyOrgName(name);
  let slug = base;
  let attempts = 0;
  while (await prisma.organization.findUnique({ where: { slug } })) {
    slug = `${base}-${randomBytes(2).toString("hex")}`;
    attempts += 1;
    if (attempts > 20) {
      throw new Error("Could not generate a unique organization slug");
    }
  }
  return slug;
}

export async function createOrganizationForSignup(params: {
  name: string;
  ownerId: string;
  ownerEmail: string;
  ownerName: string;
  erpnextUserId?: string | null;
}) {
  if (!isPostgresStoreEnabled()) {
    throw new Error("DATABASE_URL required to create an organization");
  }

  const existingMembership = await prisma.teamMember.findFirst({
    where: { userId: params.ownerId },
  });
  if (existingMembership) {
    throw new Error("User already belongs to an organization");
  }

  const slug = await createUniqueOrgSlug(params.name);

  const result = await prisma.$transaction(async (tx) => {
    const org = await tx.organization.create({
      data: {
        name: params.name.trim(),
        slug,
        ownerId: params.ownerId,
        plan: "free",
      },
    });

    const member = await tx.teamMember.create({
      data: {
        orgId: org.id,
        userId: params.ownerId,
        email: params.ownerEmail.trim().toLowerCase(),
        name: params.ownerName.trim(),
        role: "org_admin",
        status: "active",
        activatedAt: new Date(),
        moduleAccess: Prisma.DbNull,
        erpnextUserId: params.erpnextUserId ?? params.ownerEmail,
      },
    });

    return { org, member };
  });

  // Best-effort: the organization and owner membership are already committed, and
  // a bootstrap failure is recorded on the org for retry rather than rolled back.
  try {
    await ensureTenantErpBootstrap(result.org.id);
  } catch (err) {
    console.error("[org] tenant ERP bootstrap failed:", err);
  }

  return result;
}

export async function getOrganizationById(orgId: string) {
  if (!isPostgresStoreEnabled()) return null;
  return prisma.organization.findUnique({ where: { id: orgId } });
}

export function erpnextNamespacedSlug(orgSlug: string, localSlug: string): string {
  return `${orgSlug}-${localSlug}`;
}

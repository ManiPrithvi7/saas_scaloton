/**
 * Ensure org_admin TeamMember for existing ERPNext System Manager users in default org.
 * Usage: npx tsx scripts/bootstrap-team.ts
 */
import { Prisma } from "@prisma/client";
import { prisma } from "../src/lib/users/db";

const SYSTEM_MANAGER = "System Manager";

async function main() {
  if (!process.env.DATABASE_URL) {
    console.error("DATABASE_URL required");
    process.exit(1);
  }

  const org = await prisma.organization.findUnique({ where: { slug: "default" } });
  if (!org) {
    console.error("Default organization not found — run migrations first");
    process.exit(1);
  }

  const users = await prisma.user.findMany();
  let ensured = 0;

  for (const user of users) {
    const roles = Array.isArray(user.erpnextRoles) ? (user.erpnextRoles as string[]) : [];
    if (!roles.includes(SYSTEM_MANAGER)) continue;

    const existing = await prisma.teamMember.findFirst({
      where: { userId: user.id, orgId: org.id },
    });
    if (existing) continue;

    await prisma.teamMember.create({
      data: {
        orgId: org.id,
        userId: user.id,
        email: user.email,
        name: user.name,
        role: "org_admin",
        status: "active",
        activatedAt: new Date(),
        moduleAccess: Prisma.DbNull,
        erpnextUserId: user.erpnextUserId ?? user.id,
      },
    });
    ensured++;
  }

  console.info(`Bootstrap complete. org_admin members created: ${ensured}`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});

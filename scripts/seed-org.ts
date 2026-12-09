#!/usr/bin/env npx tsx
/** Idempotent check after migration — default org is created by SQL migration. */
import { PrismaClient } from "@prisma/client";

const prisma = new PrismaClient();

async function main() {
  const org = await prisma.organization.findUnique({ where: { slug: "default" } });
  if (!org) {
    console.error("Default organization missing — run prisma migrate deploy");
    process.exit(1);
  }
  console.log("Organization OK:", org.slug, org.id, "plan:", org.plan ?? "free");
}

main()
  .catch((err) => {
    console.error(err);
    process.exit(1);
  })
  .finally(() => prisma.$disconnect());

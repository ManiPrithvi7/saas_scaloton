/**
 * One-time migration: .data/users.json → Postgres
 * Run: DATABASE_URL=... npx tsx scripts/migrate-users.ts
 */
import { promises as fs } from "node:fs";
import path from "node:path";
import { encryptSecret } from "../src/lib/users/crypto";
import { prisma } from "../src/lib/users/db";

type FileUser = {
  id: string;
  email: string;
  name: string;
  passwordHash?: string;
  erpnextUserId?: string | null;
  erpnextApiKey?: string | null;
  erpnextApiSecret?: string | null;
  erpnextRoles?: string[];
};

async function main() {
  if (!process.env.DATABASE_URL) {
    console.error("DATABASE_URL is required");
    process.exit(1);
  }

  const storePath =
    process.env.USER_STORE_PATH ?? path.join(process.cwd(), ".data", "users.json");

  let users: FileUser[] = [];
  try {
    const raw = await fs.readFile(storePath, "utf8");
    users = (JSON.parse(raw) as { users: FileUser[] }).users ?? [];
  } catch {
    console.log("No file store found at", storePath);
    return;
  }

  let migrated = 0;
  let skipped = 0;

  for (const u of users) {
    const email = u.email.trim().toLowerCase();
    const existing = await prisma.user.findUnique({ where: { email } });
    if (existing) {
      skipped++;
      continue;
    }

    let secretEnc: string | null = null;
    if (u.erpnextApiSecret) {
      const looksEncrypted = u.erpnextApiSecret.includes(":");
      secretEnc = looksEncrypted ? u.erpnextApiSecret : encryptSecret(u.erpnextApiSecret);
    }

    await prisma.user.create({
      data: {
        id: u.id,
        email,
        name: u.name,
        passwordHash: u.passwordHash ?? null,
        erpnextUserId: u.erpnextUserId ?? null,
        erpnextApiKey: u.erpnextApiKey ?? null,
        erpnextApiSecretEnc: secretEnc,
        erpnextRoles: u.erpnextRoles ?? [],
      },
    });
    migrated++;
  }

  console.log(`Migration complete: ${migrated} migrated, ${skipped} skipped`);
}

main()
  .catch((e) => {
    console.error(e);
    process.exit(1);
  })
  .finally(() => prisma.$disconnect());

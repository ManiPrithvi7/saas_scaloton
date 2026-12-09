/**
 * Read-only audit of ERPNext credential state, to decide whether
 * ALLOW_SERVICE_ACCOUNT_FALLBACK can be turned off.
 * Run: DATABASE_URL=... npx tsx scripts/audit-erpnext-credentials.ts
 *
 * Prints counts only. No email, no user id, no key material.
 */
import { prisma } from "../src/lib/users/db";
import { decryptSecret, SecretDecryptError } from "../src/lib/users/crypto";

async function main() {
  if (!process.env.DATABASE_URL?.trim()) {
    console.error("DATABASE_URL is required");
    process.exit(1);
  }
  if (!process.env.USER_SECRET_ENCRYPTION_KEY) {
    console.warn(
      "USER_SECRET_ENCRYPTION_KEY is unset: decrypting against NEXTAUTH_SECRET, so a secret" +
        " rotation would be reported as decrypt-failed rather than as what it is."
    );
  }

  const users = await prisma.user.findMany({
    select: { erpnextApiKey: true, erpnextApiSecretEnc: true, erpnextUserId: true },
  });

  let provisioned = 0;
  let unprovisioned = 0;
  let decryptFailed = 0;
  const distinctKeys = new Set<string>();

  for (const user of users) {
    if (!user.erpnextApiKey || !user.erpnextApiSecretEnc) {
      unprovisioned++;
      continue;
    }
    distinctKeys.add(user.erpnextApiKey);
    try {
      decryptSecret(user.erpnextApiSecretEnc);
      provisioned++;
    } catch (err) {
      if (!(err instanceof SecretDecryptError)) throw err;
      decryptFailed++;
    }
  }

  const [orgs, memberships] = await Promise.all([
    prisma.organization.count(),
    prisma.teamMember.groupBy({ by: ["orgId"], _count: { _all: true } }),
  ]);
  const orgsWithMembers = memberships.filter((m) => m._count._all > 0).length;

  console.log(`users:            ${users.length}`);
  console.log(`  provisioned:    ${provisioned}`);
  console.log(`  unprovisioned:  ${unprovisioned}`);
  console.log(`  decrypt-failed: ${decryptFailed}`);
  console.log(`distinct api keys among provisioned: ${distinctKeys.size}`);
  console.log(`organizations:    ${orgs} (${orgsWithMembers} with members)`);

  // The precondition for ALLOW_SERVICE_ACCOUNT_FALLBACK=false.
  if (unprovisioned === 0 && decryptFailed === 0 && users.length > 0) {
    console.log("\nEvery user resolves to its own ERP identity. The fallback can be disabled.");
  } else {
    console.log(
      `\nDo not disable ALLOW_SERVICE_ACCOUNT_FALLBACK yet: ${unprovisioned + decryptFailed}` +
        ` of ${users.length} users would lose their ERP reads.`
    );
  }
}

main()
  .catch((e) => {
    console.error(e);
    process.exit(1);
  })
  .finally(() => prisma.$disconnect());

-- Create Organization table
CREATE TABLE "Organization" (
    "id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "slug" TEXT NOT NULL,
    "ownerId" TEXT NOT NULL,
    "plan" TEXT DEFAULT 'free',
    "subscriptionId" TEXT,
    "settings" JSONB,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "Organization_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "Organization_slug_key" ON "Organization"("slug");

-- Default org for existing tenantId=data migration
INSERT INTO "Organization" ("id", "name", "slug", "ownerId", "plan", "createdAt", "updatedAt")
SELECT
    'org_default',
    'Default Organization',
    'default',
    COALESCE(
        (SELECT "userId" FROM "TeamMember" WHERE "role" = 'Admin' ORDER BY "createdAt" ASC LIMIT 1),
        (SELECT "id" FROM "User" ORDER BY "createdAt" ASC LIMIT 1),
        'unknown'
    ),
    'free',
    CURRENT_TIMESTAMP,
    CURRENT_TIMESTAMP
WHERE NOT EXISTS (SELECT 1 FROM "Organization" WHERE "slug" = 'default');

-- TeamMember: add orgId, migrate roles, drop tenantId
ALTER TABLE "TeamMember" ADD COLUMN IF NOT EXISTS "orgId" TEXT;
UPDATE "TeamMember" SET "orgId" = 'org_default' WHERE "orgId" IS NULL;
UPDATE "TeamMember" SET "role" = 'org_admin' WHERE "role" = 'Admin';
UPDATE "TeamMember" SET "role" = 'manager' WHERE "role" = 'Manager';
UPDATE "TeamMember" SET "role" = 'member' WHERE "role" = 'User';
ALTER TABLE "TeamMember" ALTER COLUMN "orgId" SET NOT NULL;
ALTER TABLE "TeamMember" DROP CONSTRAINT IF EXISTS "TeamMember_userId_key";
DROP INDEX IF EXISTS "TeamMember_tenantId_status_idx";
DROP INDEX IF EXISTS "TeamMember_tenantId_email_idx";
ALTER TABLE "TeamMember" DROP COLUMN IF EXISTS "tenantId";
CREATE UNIQUE INDEX IF NOT EXISTS "TeamMember_userId_orgId_key" ON "TeamMember"("userId", "orgId");
CREATE INDEX IF NOT EXISTS "TeamMember_orgId_status_idx" ON "TeamMember"("orgId", "status");
CREATE INDEX IF NOT EXISTS "TeamMember_orgId_email_idx" ON "TeamMember"("orgId", "email");

-- ModuleConfig: tenantId -> orgId
ALTER TABLE "ModuleConfig" ADD COLUMN IF NOT EXISTS "orgId" TEXT;
UPDATE "ModuleConfig" SET "orgId" = 'org_default' WHERE "orgId" IS NULL;
ALTER TABLE "ModuleConfig" ALTER COLUMN "orgId" SET NOT NULL;
DROP INDEX IF EXISTS "ModuleConfig_tenantId_moduleSlug_key";
ALTER TABLE "ModuleConfig" DROP COLUMN IF EXISTS "tenantId";
CREATE UNIQUE INDEX IF NOT EXISTS "ModuleConfig_orgId_moduleSlug_key" ON "ModuleConfig"("orgId", "moduleSlug");

-- CustomModule: tenantId -> orgId
ALTER TABLE "CustomModule" ADD COLUMN IF NOT EXISTS "orgId" TEXT;
UPDATE "CustomModule" SET "orgId" = 'org_default' WHERE "orgId" IS NULL;
ALTER TABLE "CustomModule" ALTER COLUMN "orgId" SET NOT NULL;
DROP INDEX IF EXISTS "CustomModule_tenantId_slug_key";
ALTER TABLE "CustomModule" DROP COLUMN IF EXISTS "tenantId";
CREATE UNIQUE INDEX IF NOT EXISTS "CustomModule_orgId_slug_key" ON "CustomModule"("orgId", "slug");

-- DocTypeConfig
CREATE TABLE IF NOT EXISTS "DocTypeConfig" (
    "id" TEXT NOT NULL,
    "orgId" TEXT NOT NULL,
    "doctypeName" TEXT NOT NULL,
    "listFields" JSONB,
    "hiddenFields" JSONB,
    "sectionOrder" JSONB,
    "defaultValues" JSONB,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "DocTypeConfig_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX IF NOT EXISTS "DocTypeConfig_orgId_doctypeName_key" ON "DocTypeConfig"("orgId", "doctypeName");

-- Foreign keys
ALTER TABLE "Organization" DROP CONSTRAINT IF EXISTS "Organization_ownerId_fkey";
ALTER TABLE "Organization" ADD CONSTRAINT "Organization_ownerId_fkey"
    FOREIGN KEY ("ownerId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "TeamMember" DROP CONSTRAINT IF EXISTS "TeamMember_orgId_fkey";
ALTER TABLE "TeamMember" ADD CONSTRAINT "TeamMember_orgId_fkey"
    FOREIGN KEY ("orgId") REFERENCES "Organization"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "ModuleConfig" DROP CONSTRAINT IF EXISTS "ModuleConfig_orgId_fkey";
ALTER TABLE "ModuleConfig" ADD CONSTRAINT "ModuleConfig_orgId_fkey"
    FOREIGN KEY ("orgId") REFERENCES "Organization"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "CustomModule" DROP CONSTRAINT IF EXISTS "CustomModule_orgId_fkey";
ALTER TABLE "CustomModule" ADD CONSTRAINT "CustomModule_orgId_fkey"
    FOREIGN KEY ("orgId") REFERENCES "Organization"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "DocTypeConfig" DROP CONSTRAINT IF EXISTS "DocTypeConfig_orgId_fkey";
ALTER TABLE "DocTypeConfig" ADD CONSTRAINT "DocTypeConfig_orgId_fkey"
    FOREIGN KEY ("orgId") REFERENCES "Organization"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- Fix ownerId if it was 'unknown'
UPDATE "Organization" o
SET "ownerId" = (
    SELECT tm."userId" FROM "TeamMember" tm
    WHERE tm."orgId" = o."id" AND tm."role" = 'org_admin'
    ORDER BY tm."createdAt" ASC LIMIT 1
)
WHERE o."slug" = 'default'
  AND NOT EXISTS (SELECT 1 FROM "User" u WHERE u."id" = o."ownerId");

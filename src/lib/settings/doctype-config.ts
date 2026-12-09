import { Prisma } from "@prisma/client";
import { isPostgresStoreEnabled, prisma } from "@/lib/users/db";
import { parseStringArrayField } from "@/lib/modules/module-config";

export type DocTypeConfigRecord = {
  id: string;
  orgId: string;
  doctypeName: string;
  listFields: unknown;
  hiddenFields: unknown;
  sectionOrder: unknown;
  defaultValues: unknown;
};

export type DocTypeConfigPatch = Partial<
  Pick<DocTypeConfigRecord, "listFields" | "hiddenFields" | "sectionOrder" | "defaultValues">
>;

function jsonOptional(value: unknown) {
  if (value === undefined) return undefined;
  if (value === null) return Prisma.DbNull;
  return value;
}

function toRecord(row: {
  id: string;
  orgId: string;
  doctypeName: string;
  listFields: unknown;
  hiddenFields: unknown;
  sectionOrder: unknown;
  defaultValues: unknown;
}): DocTypeConfigRecord {
  return row;
}

export async function listDocTypeConfigs(orgId: string): Promise<DocTypeConfigRecord[]> {
  if (!isPostgresStoreEnabled()) return [];
  const rows = await prisma.docTypeConfig.findMany({ where: { orgId } });
  return rows.map(toRecord);
}

export async function getDocTypeConfig(
  orgId: string,
  doctypeName: string
): Promise<DocTypeConfigRecord | null> {
  if (!isPostgresStoreEnabled()) return null;
  const row = await prisma.docTypeConfig.findUnique({
    where: { orgId_doctypeName: { orgId, doctypeName } },
  });
  return row ? toRecord(row) : null;
}

export async function upsertDocTypeConfig(
  orgId: string,
  doctypeName: string,
  patch: DocTypeConfigPatch
): Promise<DocTypeConfigRecord> {
  if (!isPostgresStoreEnabled()) {
    throw new Error("DATABASE_URL required for DocType settings");
  }

  const row = await prisma.docTypeConfig.upsert({
    where: { orgId_doctypeName: { orgId, doctypeName } },
    create: {
      orgId,
      doctypeName,
      listFields: jsonOptional(patch.listFields),
      hiddenFields: jsonOptional(patch.hiddenFields),
      sectionOrder: jsonOptional(patch.sectionOrder),
      defaultValues: jsonOptional(patch.defaultValues),
    },
    update: {
      ...(patch.listFields !== undefined ? { listFields: jsonOptional(patch.listFields) } : {}),
      ...(patch.hiddenFields !== undefined ? { hiddenFields: jsonOptional(patch.hiddenFields) } : {}),
      ...(patch.sectionOrder !== undefined ? { sectionOrder: jsonOptional(patch.sectionOrder) } : {}),
      ...(patch.defaultValues !== undefined
        ? { defaultValues: jsonOptional(patch.defaultValues) }
        : {}),
    },
  });
  return toRecord(row);
}

export async function deleteDocTypeConfig(orgId: string, doctypeName: string): Promise<boolean> {
  if (!isPostgresStoreEnabled()) return false;
  try {
    await prisma.docTypeConfig.delete({
      where: { orgId_doctypeName: { orgId, doctypeName } },
    });
    return true;
  } catch {
    return false;
  }
}

export { parseStringArrayField };

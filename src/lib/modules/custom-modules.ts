import type { CustomDocType, CustomModule } from "@prisma/client";
import { prisma } from "@/lib/users/db";
import { assignSlug, doctypeToSlug } from "@/lib/erpnext/slugs";
import type { FieldSchema } from "@/types/custom-module";

export type CustomModuleWithDoctypes = CustomModule & { doctypes: CustomDocType[] };

export function slugifyModuleName(name: string): string {
  return doctypeToSlug(name);
}

export async function listCustomModules(orgId: string): Promise<CustomModuleWithDoctypes[]> {
  return prisma.customModule.findMany({
    where: { orgId },
    include: { doctypes: { orderBy: { name: "asc" } } },
    orderBy: [{ order: "asc" }, { name: "asc" }],
  });
}

export async function getCustomModule(
  id: string,
  orgId: string
): Promise<CustomModuleWithDoctypes | null> {
  return prisma.customModule.findFirst({
    where: { id, orgId },
    include: { doctypes: { orderBy: { name: "asc" } } },
  });
}

/** Settings tree URLs are keyed by slug, not by Postgres id. */
export async function getCustomModuleBySlug(
  slug: string,
  orgId: string
): Promise<CustomModuleWithDoctypes | null> {
  return prisma.customModule.findFirst({
    where: { orgId, slug },
    include: { doctypes: { orderBy: { name: "asc" } } },
  });
}

export async function createCustomModule(input: {
  orgId: string;
  name: string;
  slug?: string;
  description?: string;
  icon?: string;
  color?: string;
  order?: number;
  createdBy?: string;
}): Promise<CustomModule> {
  // The settings tree and the dashboard are both keyed by slug, so a slug that is
  // already taken (or reserved, like "new") would make one of the two unreachable.
  const taken = await prisma.customModule
    .findMany({ where: { orgId: input.orgId }, select: { slug: true } })
    .then((rows) => new Set(rows.map((row) => row.slug)));
  const slug = assignSlug(input.name, taken, input.slug?.trim() || undefined);
  return prisma.customModule.create({
    data: {
      orgId: input.orgId,
      name: input.name.trim(),
      slug,
      description: input.description?.trim() || null,
      icon: input.icon?.trim() || null,
      color: input.color?.trim() || null,
      order: input.order ?? 0,
      createdBy: input.createdBy ?? null,
    },
  });
}

export async function updateCustomModule(
  id: string,
  orgId: string,
  data: Partial<{
    name: string;
    slug: string;
    description: string | null;
    icon: string | null;
    color: string | null;
    order: number;
    isActive: boolean;
    publishedAt: Date | null;
  }>
): Promise<CustomModule | null> {
  const existing = await prisma.customModule.findFirst({ where: { id, orgId } });
  if (!existing) return null;
  return prisma.customModule.update({
    where: { id },
    data: {
      ...(data.name !== undefined ? { name: data.name.trim() } : {}),
      ...(data.slug !== undefined ? { slug: data.slug.trim() } : {}),
      ...(data.description !== undefined ? { description: data.description } : {}),
      ...(data.icon !== undefined ? { icon: data.icon } : {}),
      ...(data.color !== undefined ? { color: data.color } : {}),
      ...(data.order !== undefined ? { order: data.order } : {}),
      ...(data.isActive !== undefined ? { isActive: data.isActive } : {}),
      ...(data.publishedAt !== undefined ? { publishedAt: data.publishedAt } : {}),
    },
  });
}

export async function deleteCustomModule(id: string, orgId: string): Promise<boolean> {
  const existing = await prisma.customModule.findFirst({ where: { id, orgId } });
  if (!existing) return false;
  await prisma.customModule.delete({ where: { id } });
  return true;
}

export async function createCustomDocType(input: {
  moduleId: string;
  name: string;
  slug?: string;
  description?: string;
  isSubmittable?: boolean;
  fieldSchema?: FieldSchema;
}): Promise<CustomDocType> {
  const taken = await prisma.customDocType
    .findMany({ where: { moduleId: input.moduleId }, select: { slug: true } })
    .then((rows) => new Set(rows.map((row) => row.slug)));
  const slug = assignSlug(input.name, taken, input.slug?.trim() || undefined);
  return prisma.customDocType.create({
    data: {
      moduleId: input.moduleId,
      name: input.name.trim(),
      slug,
      description: input.description?.trim() || null,
      isSubmittable: input.isSubmittable ?? false,
      fieldSchema: input.fieldSchema ?? [],
    },
  });
}

export async function updateCustomDocType(
  id: string,
  moduleId: string,
  data: Partial<{
    name: string;
    slug: string;
    description: string | null;
    isActive: boolean;
    isSubmittable: boolean;
    fieldSchema: FieldSchema;
    erpnextDoctype: string | null;
    publishedAt: Date | null;
  }>
): Promise<CustomDocType | null> {
  const existing = await prisma.customDocType.findFirst({ where: { id, moduleId } });
  if (!existing) return null;
  return prisma.customDocType.update({
    where: { id },
    data: {
      ...(data.name !== undefined ? { name: data.name.trim() } : {}),
      ...(data.slug !== undefined ? { slug: data.slug.trim() } : {}),
      ...(data.description !== undefined ? { description: data.description } : {}),
      ...(data.isActive !== undefined ? { isActive: data.isActive } : {}),
      ...(data.isSubmittable !== undefined ? { isSubmittable: data.isSubmittable } : {}),
      ...(data.fieldSchema !== undefined ? { fieldSchema: data.fieldSchema } : {}),
      ...(data.erpnextDoctype !== undefined ? { erpnextDoctype: data.erpnextDoctype } : {}),
      ...(data.publishedAt !== undefined ? { publishedAt: data.publishedAt } : {}),
    },
  });
}

export async function deleteCustomDocType(id: string, moduleId: string): Promise<boolean> {
  const existing = await prisma.customDocType.findFirst({ where: { id, moduleId } });
  if (!existing) return false;
  await prisma.customDocType.delete({ where: { id } });
  return true;
}

export async function listPublishedCustomModules(orgId: string): Promise<CustomModuleWithDoctypes[]> {
  return prisma.customModule.findMany({
    where: { orgId, isActive: true, publishedAt: { not: null } },
    include: {
      doctypes: {
        where: { isActive: true, erpnextDoctype: { not: null } },
        orderBy: { name: "asc" },
      },
    },
    orderBy: [{ order: "asc" }, { name: "asc" }],
  });
}

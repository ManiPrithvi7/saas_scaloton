/**
 * A published entity whose local field list is newer than its last publish is
 * stale: ERPNext still has the previous set of fields.
 */

/** Publish writes `publishedAt` and bumps `updatedAt` in the same statement. */
const SAME_WRITE_TOLERANCE_MS = 5_000;

export type PublishTimes = {
  erpnextDoctype: string | null;
  publishedAt: Date | null;
  updatedAt: Date;
};

export function isFieldSchemaStale(entity: PublishTimes): boolean {
  if (!entity.erpnextDoctype || !entity.publishedAt) return false;
  return entity.updatedAt.getTime() - entity.publishedAt.getTime() > SAME_WRITE_TOLERANCE_MS;
}

/**
 * Normalize values before JSON snapshot compare so `undefined` vs `null`
 * does not falsely mark documents as dirty (common with ERPNext optional fields).
 */
export function normalizeForSnapshot(value: unknown): unknown {
  if (value === undefined) return null;
  if (value === null) return null;
  if (Array.isArray(value)) return value.map(normalizeForSnapshot);
  if (typeof value === "object") {
    const o = value as Record<string, unknown>;
    const out: Record<string, unknown> = {};
    for (const key of Object.keys(o)) {
      out[key] = normalizeForSnapshot(o[key]);
    }
    return out;
  }
  return value;
}

export function snapshotNormalizedDoc(doc: Record<string, unknown>): string {
  try {
    return JSON.stringify(normalizeForSnapshot(doc));
  } catch {
    return "";
  }
}

import type { DocField } from "@/types/erpnext-meta";

/** Static `a\nb\nc` options; null when options names a DocType instead. */
export function parseStaticSelectOptions(field: DocField): string[] | null {
  const raw = (field.options ?? "").trim();
  if (!raw) return [];
  if (raw.includes("\n")) {
    return raw
      .split("\n")
      .map((s) => s.trim())
      .filter(Boolean);
  }
  return null;
}

/** True when options is a single DocType name (dynamic select). */
export function looksLikeDoctypeName(value: string): boolean {
  const s = value.trim();
  if (!s || s.includes("\n")) return false;
  return /^[A-Z][A-Za-z0-9 &/-]*$/.test(s);
}

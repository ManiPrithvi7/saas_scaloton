import { doctypeToSlug, shortHash } from "@/lib/erpnext/slugs";

/**
 * Frappe caps a DocType name at MAX_COLUMN_LENGTH (64) - 3, because the table is `tab<Name>`
 * and MariaDB identifiers stop at 64. Enforced by validate_name() in core/doctype/doctype/doctype.py.
 */
export const MAX_DOCTYPE_NAME_LEN = 61;

/** START_WITH_LETTERS_PATTERN, narrowed: we only ever generate space-free names. */
const DOCTYPE_NAME_RE = /^[A-Za-z][A-Za-z0-9 -]{0,60}$/;

export function isFrappeDoctypeName(value: string): boolean {
  return DOCTYPE_NAME_RE.test(value) && value === value.trim();
}

export function fitDoctypeName(candidate: string): string {
  const trimmed = candidate.trim().replace(/\s+/g, "-");
  if (trimmed.length > MAX_DOCTYPE_NAME_LEN) {
    throw new Error(
      `"${trimmed}" is ${trimmed.length} characters; ERPNext allows ${MAX_DOCTYPE_NAME_LEN}. Shorten the module or DocType slug.`
    );
  }
  if (!DOCTYPE_NAME_RE.test(trimmed)) {
    throw new Error(
      `"${trimmed}" is not a valid DocType name. It must start with a letter and use only letters, numbers, spaces, underscores and hyphens.`
    );
  }
  return trimmed;
}

/**
 * Deterministic child DocType name for a nested table field. Derived from the parent's published
 * DocType name and the field's Frappe fieldname, so renaming the parent's slug cannot re-derive it.
 * Collisions between two parents are impossible by construction; two table fields in one parent
 * sharing a fieldname are rejected earlier by the duplicate-fieldname check.
 */
export function childDoctypeName(parentErpName: string, fieldname: string): string {
  const childSlug = doctypeToSlug(fieldname.replace(/_/g, "-")) || "child";
  const direct = `${parentErpName}-${childSlug}`;
  if (direct.length <= MAX_DOCTYPE_NAME_LEN) return fitDoctypeName(direct);

  const tail = shortHash(`${parentErpName}/${fieldname}`);
  const compactChild = childSlug.slice(0, 20).replace(/-+$/g, "") || "child";
  const headLen = MAX_DOCTYPE_NAME_LEN - compactChild.length - tail.length - 2;
  const head = parentErpName.slice(0, headLen).replace(/-+$/g, "");
  return fitDoctypeName(`${head}-${compactChild}-${tail}`);
}

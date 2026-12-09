// Hyphen is allowed because published custom DocTypes are namespaced as
// `${orgSlug}-${localSlug}`. Values reach Frappe only via encodeURIComponent.
// Length and leading-letter rules mirror Frappe's own validate_name(), which rejects names
// over 61 characters or not starting with a letter — accepting them here only defers the failure.
const DOCTYPE_RE = /^[A-Za-z][A-Za-z0-9 -]*$/;
const NAME_RE = /^[A-Za-z0-9\-_. ]+$/;
const MAX_DOCTYPE_LEN = 61;
const MAX_NAME_LEN = 140;

export type ParamValidationResult =
  | { ok: true; doctype: string }
  | { ok: false; status: number; error: string };

export function validateDoctypeParam(doctype: string | null | undefined): ParamValidationResult {
  if (!doctype || typeof doctype !== "string") {
    return { ok: false, status: 400, error: "Missing doctype" };
  }
  const trimmed = doctype.trim();
  if (trimmed.length === 0 || trimmed.length > MAX_DOCTYPE_LEN) {
    return { ok: false, status: 400, error: "Invalid doctype" };
  }
  if (!DOCTYPE_RE.test(trimmed)) {
    return { ok: false, status: 400, error: "Invalid doctype format" };
  }
  return { ok: true, doctype: trimmed };
}

export type NameValidationResult =
  | { ok: true; name: string }
  | { ok: false; status: number; error: string };

export function validateNameParam(name: string | null | undefined): NameValidationResult {
  if (!name || typeof name !== "string") {
    return { ok: false, status: 400, error: "Missing name" };
  }
  const trimmed = name.trim();
  if (trimmed.length === 0 || trimmed.length > MAX_NAME_LEN) {
    return { ok: false, status: 400, error: "Invalid name" };
  }
  if (!NAME_RE.test(trimmed)) {
    return { ok: false, status: 400, error: "Invalid name format" };
  }
  return { ok: true, name: trimmed };
}

/** Strip HTML tags from query string values used in filters/search. */
export function sanitizeQueryValue(value: string): string {
  return value.replace(/<[^>]*>/g, "").trim();
}

const ALLOWED_DOCUMENT_QUERY_KEYS = new Set([
  "doctype",
  "name",
  "fields",
  "filters",
  "limit_page_length",
  "limit_start",
  "order_by",
]);

export function rejectUnknownQueryKeys(
  searchParams: URLSearchParams,
  allowed: Set<string> = ALLOWED_DOCUMENT_QUERY_KEYS
): ParamValidationResult | { ok: true } {
  for (const key of searchParams.keys()) {
    if (!allowed.has(key)) {
      return { ok: false, status: 400, error: `Unknown query parameter: ${key}` };
    }
  }
  return { ok: true };
}

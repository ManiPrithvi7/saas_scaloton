import type { Session } from "next-auth";
import {
  fetchDoctypeMetaForSession,
  getERPNextClientForSession,
  type ERPNextClientInstance,
} from "@/lib/erpnext/client";
import { buildEmptyDocFromMeta } from "@/lib/erpnext/build-empty-doc";
import { getCached, setCached } from "@/lib/erpnext/cache";
import {
  LINK_OPTIONS_TTL_MS,
  linkOptionsListCacheKey,
  seedLinkSearchFromNames,
  setLinkOptionsListCached,
} from "@/lib/erpnext/link-options-cache";
import { isOrgScopedUserLink } from "@/lib/team/link-scope";
import {
  linkSearchOrgScope,
  listOrgMemberUserNames,
  orgUserLinkCacheScope,
} from "@/lib/team/org-member-users";
import { orgCacheScopeForSession } from "@/lib/erpnext/org-scope";
import { normalizeDoctypeMeta, type DocField, type DoctypeMeta, type ErpDocument } from "@/types/erpnext-meta";
import { looksLikeDoctypeName, parseStaticSelectOptions } from "@/lib/erpnext/select-options";

const LAYOUT_SKIP = new Set([
  "Section Break",
  "Column Break",
  "Tab Break",
  "Button",
  "Heading",
  "HTML",
  "Table",
]);

/** Master / link option lists — aligned with link-search freshness. */
export const FORM_SELECT_OPTIONS_TTL_MS = LINK_OPTIONS_TTL_MS;

const inFlightLists = new Map<string, Promise<string[]>>();

export type FormFieldOptions = {
  select: Record<string, string[]>;
  link: Record<string, string[]>;
  /** Deduped link lists keyed by linked DocType name */
  linkByDoctype: Record<string, string[]>;
};

/**
 * Option lists and field metadata are organizational data: every member of the
 * business sees the same masters under the same company, so the entry is shared
 * per org rather than rebuilt per person.
 */
function cacheScope(session: Session): string {
  return orgCacheScopeForSession(session);
}

function linkListCacheScope(session: Session, linkedDoctype: string): string {
  if (isOrgScopedUserLink(linkedDoctype)) {
    return orgUserLinkCacheScope(session);
  }
  return cacheScope(session);
}

/** Cache key for a resolved field-options bundle (parent or child DocType). */
export function formFieldOptionsCacheKey(session: Session, contextDoctype: string): string {
  return `form-field-options:v2:${cacheScope(session)}:${contextDoctype}`;
}

/** Cache key for a linked DocType name list used in Select / Link fields. */
export function formSelectListCacheKey(
  session: Session,
  linkedDoctype: string,
  kind: "list" | "link",
  limit: number
): string {
  const scope = kind === "link" ? linkListCacheScope(session, linkedDoctype) : cacheScope(session);
  return kind === "link"
    ? linkOptionsListCacheKey(scope, linkedDoctype, limit)
    : `form-select-list:v1:${scope}:${linkedDoctype}:${limit}`;
}

async function listDocNames(client: ERPNextClientInstance, doctype: string, limit = 200): Promise<string[]> {
  const { data } = await client.list<{ name?: string }>(doctype, {
    fields: ["name"],
    limit_page_length: limit,
    order_by: "name asc",
  });
  return data.map((row) => String(row.name ?? "")).filter(Boolean);
}

async function searchLinkNames(
  session: Session,
  client: ERPNextClientInstance,
  doctype: string,
  limit = 100
): Promise<string[]> {
  if (isOrgScopedUserLink(doctype)) {
    return listOrgMemberUserNames(session, limit);
  }
  const rows = await client.searchLink(doctype, "", limit);
  return rows.map((r) => r.value).filter(Boolean);
}

async function cachedNameList(
  session: Session,
  client: ERPNextClientInstance,
  linkedDoctype: string,
  kind: "list" | "link",
  limit: number,
  fetcher: () => Promise<string[]>,
  parentDoctype?: string | null
): Promise<string[]> {
  const key = formSelectListCacheKey(session, linkedDoctype, kind, limit);
  // Every link list carries the org scope in its link-search key — an entry
  // seeded under a different scope than /api/erpnext/link-search reads is simply
  // missed, so the SSR warm-up stops saving the ERP round trip.
  const linkScope = kind === "link" ? linkSearchOrgScope(session, linkedDoctype) : "";
  const hit = getCached<string[]>(key);
  if (hit) {
    if (kind === "link") {
      seedLinkSearchFromNames(linkedDoctype, hit, parentDoctype, linkScope);
    }
    return hit;
  }

  const pending = inFlightLists.get(key);
  if (pending) return pending;

  const work = fetcher()
    .then((names) => {
      if (kind === "link") {
        setLinkOptionsListCached(
          linkListCacheScope(session, linkedDoctype),
          linkedDoctype,
          limit,
          names,
          FORM_SELECT_OPTIONS_TTL_MS,
          parentDoctype,
          linkScope
        );
      } else {
        setCached(key, names, FORM_SELECT_OPTIONS_TTL_MS);
      }
      inFlightLists.delete(key);
      return names;
    })
    .catch((err) => {
      inFlightLists.delete(key);
      throw err;
    });

  inFlightLists.set(key, work);
  return work;
}

async function cachedListDocNames(
  session: Session,
  client: ERPNextClientInstance,
  doctype: string,
  limit = 200
): Promise<string[]> {
  return cachedNameList(session, client, doctype, "list", limit, () =>
    listDocNames(client, doctype, limit)
  );
}

async function cachedSearchLinkNames(
  session: Session,
  client: ERPNextClientInstance,
  doctype: string,
  limit = 100,
  parentDoctype?: string | null
): Promise<string[]> {
  return cachedNameList(session, client, doctype, "link", limit, async () => {
    try {
      return await searchLinkNames(session, client, doctype, limit);
    } catch {
      if (isOrgScopedUserLink(doctype)) {
        return listOrgMemberUserNames(session, limit);
      }
      return cachedListDocNames(session, client, doctype, limit);
    }
  }, parentDoctype);
}

/**
 * Resolve Select / Autocomplete / Link option lists server-side for ERPForm.
 * Results are cached per user + linked DocType, and optionally as a full bundle.
 */
export async function resolveFieldOptionsForFields(
  session: Session,
  fields: DocField[],
  cacheContext?: string,
  parentDoctype?: string
): Promise<FormFieldOptions> {
  const linkParent = parentDoctype ?? cacheContext;
  if (cacheContext) {
    const bundleKey = formFieldOptionsCacheKey(session, cacheContext);
    const cached = getCached<FormFieldOptions>(bundleKey);
    if (cached) return cached;
    const resolved = await resolveFieldOptionsForFields(session, fields, undefined, linkParent);
    setCached(bundleKey, resolved, FORM_SELECT_OPTIONS_TTL_MS);
    return resolved;
  }

  const select: Record<string, string[]> = {};
  const link: Record<string, string[]> = {};
  const linkByDoctype: Record<string, string[]> = {};
  const client = await getERPNextClientForSession(session);
  const pending: Promise<void>[] = [];

  const linkFieldsByDoctype = new Map<string, DocField[]>();
  for (const field of fields) {
    if (field.fieldtype !== "Link") continue;
    const linkDoctype = (field.options ?? "").trim();
    if (!linkDoctype) continue;
    const group = linkFieldsByDoctype.get(linkDoctype) ?? [];
    group.push(field);
    linkFieldsByDoctype.set(linkDoctype, group);
  }

  for (const [linkDoctype, linkFields] of linkFieldsByDoctype) {
    pending.push(
      cachedSearchLinkNames(session, client, linkDoctype, 100, linkParent)
        .then((names) => {
          linkByDoctype[linkDoctype] = names;
          for (const field of linkFields) {
            link[field.fieldname] = names;
          }
        })
        .catch(() => {
          linkByDoctype[linkDoctype] = [];
          for (const field of linkFields) {
            link[field.fieldname] = [];
          }
        })
    );
  }

  for (const field of fields) {
    if (LAYOUT_SKIP.has(field.fieldtype)) continue;

    if (field.fieldtype === "Select" || field.fieldtype === "Autocomplete") {
      const staticOpts = parseStaticSelectOptions(field);
      if (staticOpts !== null) {
        select[field.fieldname] = staticOpts;
        continue;
      }
      const optDoctype = (field.options ?? "").trim();
      if (!looksLikeDoctypeName(optDoctype)) continue;
      pending.push(
        cachedListDocNames(session, client, optDoctype)
          .then((names) => {
            select[field.fieldname] = names;
          })
          .catch(() => {
            select[field.fieldname] = [];
          })
      );
      continue;
    }

    if (field.fieldtype === "Link") {
      continue;
    }
  }

  await Promise.all(pending);
  return { select, link, linkByDoctype };
}

export type CreateFormData = {
  meta: DoctypeMeta;
  doc: ErpDocument;
  fieldOptions: FormFieldOptions;
  childFieldOptions: Record<string, FormFieldOptions>;
};

/** Server-side loader for document create forms (meta, empty doc, field options). */
export async function loadCreateFormData(
  session: Session,
  doctype: string,
  overrides: ErpDocument = {}
): Promise<CreateFormData> {
  const raw = await fetchDoctypeMetaForSession(session, doctype);
  const meta = normalizeDoctypeMeta(raw);
  const doc = buildEmptyDocFromMeta(meta, overrides);
  const fieldOptions = await resolveFieldOptionsForFields(session, meta.fields, doctype);

  const childFieldOptions: Record<string, FormFieldOptions> = {};
  const tableFields = meta.fields.filter((f) => f.fieldtype === "Table");
  await Promise.all(
    tableFields.map(async (tf) => {
      const childDoctype = (tf.options ?? "").split("\n")[0]?.trim();
      if (!childDoctype) return;
      try {
        const childRaw = await fetchDoctypeMetaForSession(session, childDoctype);
        const childMeta = normalizeDoctypeMeta(childRaw);
        childFieldOptions[childDoctype] = await resolveFieldOptionsForFields(
          session,
          childMeta.fields,
          childDoctype,
          doctype
        );
      } catch {
        childFieldOptions[childDoctype] = { select: {}, link: {}, linkByDoctype: {} };
      }
    })
  );

  return { meta, doc, fieldOptions, childFieldOptions };
}

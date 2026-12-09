import type { Session } from "next-auth";
import { getCached, setCached } from "@/lib/erpnext/cache";
import { getERPNextClientForSession } from "@/lib/erpnext/client";
import {
  assertPermittedDoctypeForSession,
  type DoctypeGuardResult,
} from "@/lib/erpnext/permitted-doctypes";
import { normalizeDoctypeMeta, type DocField } from "@/types/erpnext-meta";

function collectLinkTargets(fields: DocField[]): Set<string> {
  const targets = new Set<string>();
  for (const field of fields) {
    if (field.fieldtype !== "Link") continue;
    const options = (field.options ?? "").trim();
    if (options) targets.add(options);
  }
  return targets;
}

async function getLinkTargetsForParent(session: Session, parentDoctype: string): Promise<Set<string>> {
  const cacheKey = `meta-links:${parentDoctype}`;
  const cached = getCached<string[]>(cacheKey);
  if (cached) return new Set(cached);

  const client = await getERPNextClientForSession(session);
  const raw = await client.getDoctypeMeta(parentDoctype);
  const meta = normalizeDoctypeMeta(raw);
  const targets = [...collectLinkTargets(meta.fields)];
  setCached(cacheKey, targets, 24 * 60 * 60 * 1000);
  return new Set(targets);
}

/**
 * Allow link-search for registry/lookup doctypes, or Link targets declared on a permitted parent form.
 */
export async function assertLinkSearchPermitted(
  session: Session,
  linkDoctype: string,
  parentDoctype?: string | null
): Promise<DoctypeGuardResult> {
  const direct = await assertPermittedDoctypeForSession(session, linkDoctype);
  if (direct.ok) return direct;

  const parent = parentDoctype?.trim();
  if (!parent) return direct;

  const parentCheck = await assertPermittedDoctypeForSession(session, parent);
  if (!parentCheck.ok) return parentCheck;

  try {
    const targets = await getLinkTargetsForParent(session, parent);
    if (targets.has(linkDoctype)) {
      return { ok: true, doctype: linkDoctype };
    }
  } catch {
    return direct;
  }

  return direct;
}

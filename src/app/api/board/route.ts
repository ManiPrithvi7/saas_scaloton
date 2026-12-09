import type { NextRequest } from "next/server";
import { NextResponse } from "next/server";
import type { Session } from "next-auth";
import axios from "axios";
import { getERPNextClientForSession, fetchDoctypeMetaForSession } from "@/lib/erpnext/client";
import { orgCompanyForSession } from "@/lib/erpnext/org-scope";
import { fetchInbox } from "@/lib/reserves/client";
import { splitReserveCards, toReserveCards } from "@/lib/reserves/board";
import { normalizeDoctypeMeta, type DocField } from "@/types/erpnext-meta";
import { assertPermittedDoctypeForSession } from "@/lib/erpnext/permitted-doctypes";
import { getModuleRegistryForSession, type ModuleRegistry } from "@/lib/erpnext/module-registry";
import { buildDocHref } from "@/lib/erpnext/slugs";
import { rejectUnknownQueryKeys } from "@/lib/erpnext/validate-params";
import { orgIdFromSessionOrDefault, requireSession } from "@/lib/modules/api-auth";
import { getOrganizationById } from "@/lib/organizations/org";
import { isPostgresStoreEnabled, prisma } from "@/lib/users/db";
import { isOrgRole, mapFlowRoleToErpnextRoles } from "@/lib/team/roles";
import { bucketCards, type BoardCard, type BoardMove, type BoardStage, type RawCard } from "@/lib/board/bucket";

/**
 * Deliberately not handleDocumentGet: that path retries a denied read with the
 * service account, and a board that fans out across doctypes would turn one
 * unpermitted entity into site-wide data.
 */

const DEFAULT_LIMIT = 25;
const MAX_LIMIT = 100;
/** Columns the row logic owns, so they never double up as the card title. */
const FRAMEWORK_FIELDS = new Set(["name", "workflow_state", "owner", "modified", "docstatus", "creation"]);

function labelFields(fields: DocField[]): string[] {
  return fields
    .filter((f) => f.in_list_view && !f.hidden && !FRAMEWORK_FIELDS.has(f.fieldname))
    .slice(0, 2)
    .map((f) => f.fieldname);
}

/** The ERPNext role names a move may name, plus All, which every site user holds. */
function myRoles(orgRole: string | undefined): string[] {
  const mapped = orgRole && isOrgRole(orgRole) ? mapFlowRoleToErpnextRoles(orgRole).map((r) => r.role) : [];
  return Array.from(new Set([...mapped, "All"]));
}

/** Cards deep-link through the module routes, so an entity outside them stays unlinked. */
function docHref(registry: ModuleRegistry, doctype: string, name: string): string | null {
  for (const mod of registry.modules) {
    const hit = mod.doctypes.find((d) => d.name === doctype);
    if (hit) return buildDocHref(mod.slug, hit.slug, name);
  }
  return null;
}

async function cardsFor(params: {
  client: Awaited<ReturnType<typeof getERPNextClientForSession>>;
  session: Session;
  registry: ModuleRegistry;
  doctype: string;
  limit: number;
}): Promise<RawCard[]> {
  const { client, session, registry, doctype, limit } = params;
  let labels: string[] = [];
  try {
    const meta = normalizeDoctypeMeta(await fetchDoctypeMetaForSession(session, doctype));
    labels = labelFields(meta.fields);
  } catch {
    /* an entity whose meta is unreadable still has records to show by name */
  }

  const { data } = await client.list<Record<string, unknown>>(doctype, {
    fields: ["name", "workflow_state", "owner", "modified", ...labels],
    order_by: "modified desc",
    limit_page_length: limit,
  });

  return data
    .filter((row) => typeof row.name === "string")
    .map((row) => {
      const values = labels
        .map((field) => row[field])
        .filter((v): v is string | number => typeof v === "string" || typeof v === "number")
        .map(String)
        .filter(Boolean);
      return {
        name: String(row.name),
        title: values[0] ?? String(row.name),
        subtitle: values[1],
        href: docHref(registry, doctype, String(row.name)),
        state: typeof row.workflow_state === "string" ? row.workflow_state : null,
        owner: typeof row.owner === "string" ? row.owner : null,
        modified: typeof row.modified === "string" ? row.modified : null,
      };
    });
}

export async function GET(request: NextRequest) {
  const session = await requireSession(request);
  if (session instanceof NextResponse) return session;

  const invalid = rejectUnknownQueryKeys(request.nextUrl.searchParams);
  if (!invalid.ok) return NextResponse.json({ error: invalid.error }, { status: invalid.status });

  if (!isPostgresStoreEnabled()) {
    return NextResponse.json({ error: "DATABASE_URL required" }, { status: 503 });
  }

  const searchParams = request.nextUrl.searchParams;
  const wanted = searchParams.get("doctype")?.trim() || null;
  const limit = Math.min(Number(searchParams.get("limit_page_length")) || DEFAULT_LIMIT, MAX_LIMIT);

  const orgId = orgIdFromSessionOrDefault(session);
  const org = await getOrganizationById(orgId);
  const orgSlug = org?.slug ?? "org";

  const [flows, members] = await Promise.all([
    prisma.workflow.findMany({
      where: { orgId, isActive: true, ...(wanted ? { driverDoctype: wanted } : {}) },
      include: { stages: { orderBy: { order: "asc" } }, actions: true },
    }),
    prisma.teamMember.findMany({
      where: { orgId },
      select: { email: true, role: true, department: true },
    }),
  ]);

  const departmentByEmail = new Map(
    members.map((m) => [m.email.toLowerCase(), m.department?.trim() || null] as const)
  );
  const me = members.find(
    (m) => m.email.toLowerCase() === String(session.user?.email ?? "").toLowerCase()
  );
  const roles = myRoles(me?.role ?? session.user.orgRole);
  const client = await getERPNextClientForSession(session);
  const registry = await getModuleRegistryForSession(session);

  const rows: Record<"tasks" | "upcoming" | "completed", BoardCard[]> = {
    tasks: [],
    upcoming: [],
    completed: [],
  };
  const departmentOf = (owner: string | null) =>
    owner ? (departmentByEmail.get(owner.toLowerCase()) ?? null) : null;

  for (const flow of flows) {
    const guarded = await assertPermittedDoctypeForSession(session, flow.driverDoctype);
    if (!guarded.ok) {
      return NextResponse.json({ error: guarded.error }, { status: guarded.status });
    }
    try {
      const cards = await cardsFor({ client, session, registry, doctype: flow.driverDoctype, limit });
      const bucketed = bucketCards({
        cards,
        doctype: flow.driverDoctype,
        stages: flow.stages as BoardStage[],
        moves: flow.actions as BoardMove[],
        orgSlug,
        workflowSlug: flow.slug,
        roles,
        departmentOf,
      });
      rows.tasks.push(...bucketed.tasks);
      rows.upcoming.push(...bucketed.upcoming);
      rows.completed.push(...bucketed.completed);
    } catch (err) {
      const { status, message } = client.parseError(err);
      return NextResponse.json({ error: message }, { status });
    }
  }

  const reserve = await reservesFor(client, session, limit, departmentOf);
  const reserveSplit = splitReserveCards(reserve.cards);
  rows.tasks.push(...reserveSplit.tasks);
  rows.upcoming.push(...reserveSplit.upcoming);
  rows.completed.push(...reserveSplit.completed);

  return NextResponse.json({
    rows: [
      { id: "tasks", label: "Tasks", cards: rows.tasks },
      { id: "upcoming", label: "Upcoming", cards: rows.upcoming },
      { id: "completed", label: "Completed", cards: rows.completed },
    ],
    entities: flows.map((f) => ({ slug: f.slug, name: f.name, doctype: f.driverDoctype })),
    reserves: { error: reserve.error },
  });
}

/**
 * Reserve Releases are extension-owned, so they arrive as server-authorized summaries
 * rather than a Prisma workflow graph. A site without the extension answers nothing, and
 * an unavailable ERP answers a note — either way the native board rows must still load.
 */
async function reservesFor(
  client: Awaited<ReturnType<typeof getERPNextClientForSession>>,
  session: Session,
  limit: number,
  departmentOf: (owner: string | null) => string | null
): Promise<{ cards: BoardCard[]; error: string | null }> {
  const company = await orgCompanyForSession(session);
  if (!company) return { cards: [], error: null };
  try {
    const inbox = await fetchInbox(client, { company, limit, cursor: null });
    return { cards: toReserveCards(inbox.data, departmentOf), error: null };
  } catch (err) {
    if (axios.isAxiosError(err) && [404, 403].includes(err.response?.status ?? 0)) {
      return { cards: [], error: null };
    }
    return { cards: [], error: "Reserve releases could not be read." };
  }
}

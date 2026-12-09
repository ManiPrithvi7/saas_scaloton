import type { NextRequest } from "next/server";
import { NextResponse } from "next/server";
import type { Session } from "next-auth";
import { getERPNextClientForSession, type ERPNextClientInstance } from "@/lib/erpnext/client";
import { erpErrorResponse } from "@/lib/erpnext/api-handler";
import { orgCompanyForSession } from "@/lib/erpnext/org-scope";
import { requireSession } from "@/lib/modules/api-auth";
import { orgIdFromSession } from "@/lib/settings/org-context";
import { getOrgMemberForSession, requireOrgAdminResponse } from "@/lib/settings/access";
import {
  activationProblem,
  validateEntitlementsBody,
  validateSettingsBody,
  type ReserveMembershipView,
} from "@/lib/reserves/contract";
import {
  fetchSettings,
  postSaveSettings,
  postSetUserEntitlements,
  toReserveError,
} from "@/lib/reserves/client";
import { listCompanyErpUsers } from "@/lib/team/erpnext-sync";

/**
 * Contract v2 BFF.
 *
 * Reads and membership writes use the caller's ERP identity, so the Frappe
 * controller can enforce the Tenant Company Admin / `is_reserve_admin` gate and
 * record the real actor. `save_settings` never touches membership rows; those are
 * owned by `set_user_entitlements` under `expected_revision`.
 */

function failure(err: unknown) {
  const mapped = toReserveError(err);
  return NextResponse.json({ error: mapped }, { status: mapped.status });
}

async function sessionClient(session: Session): Promise<ERPNextClientInstance | NextResponse> {
  try {
    return await getERPNextClientForSession(session);
  } catch (err) {
    return erpErrorResponse(err) ?? failure(err);
  }
}

function toMembershipView(
  membership: Awaited<ReturnType<typeof fetchSettings>>["data"]["memberships"][number]
): ReserveMembershipView {
  return {
    erpUser: membership.erpUser,
    fullName: membership.fullName,
    isHod: membership.isHod,
    isOperator: membership.isOperator,
    isReceiver: membership.isReceiver,
    isReserveAdmin: membership.isReserveAdmin,
    active: membership.active,
  };
}

export async function GET(request: NextRequest) {
  const session = await requireSession(request);
  if (session instanceof NextResponse) return session;

  const company = await orgCompanyForSession(session);
  if (!company) {
    return NextResponse.json(
      { error: "No ERPNext company is mapped to this organization." },
      { status: 503 }
    );
  }

  const client = await sessionClient(session);
  if (client instanceof NextResponse) return client;

  let companyUsers: Awaited<ReturnType<typeof listCompanyErpUsers>> = [];
  try {
    companyUsers = await listCompanyErpUsers(company);
  } catch (err) {
    // A picker that cannot list company users must not take the whole settings
    // screen down; the membership rows already returned remain usable.
    console.error("[reserves] company user lookup failed:", err);
  }

  try {
    const result = await fetchSettings(client, company);
    return NextResponse.json({
      settings: result.data,
      revision: result.revision,
      companyUsers,
    });
  } catch (err) {
    return failure(err);
  }
}

export async function PATCH(request: NextRequest) {
  const session = await requireSession(request);
  if (session instanceof NextResponse) return session;

  const orgId = orgIdFromSession(session);
  const member = await getOrgMemberForSession(session);
  const forbidden = requireOrgAdminResponse(member, orgId ?? "");
  if (forbidden) return forbidden;

  const company = await orgCompanyForSession(session);
  if (!company) {
    return NextResponse.json(
      { error: "No ERPNext company is mapped to this organization." },
      { status: 503 }
    );
  }

  const client = await sessionClient(session);
  if (client instanceof NextResponse) return client;

  let raw: unknown;
  try {
    raw = await request.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON" }, { status: 400 });
  }

  const body = validateSettingsBody(raw);
  if (!body.ok) return NextResponse.json({ error: body.error }, { status: body.status });

  // Activation precondition. Only enforced when the extension actually returned
  // memberships, so a v1 payload during the cutover is left to the controller.
  if (body.value.configuration.enabled) {
    try {
      const current = await fetchSettings(client, company);
      const memberships = current.data.memberships.map(toMembershipView);
      if (memberships.length > 0) {
        const problem = activationProblem(memberships);
        if (problem) {
          return NextResponse.json(
            { error: { code: "INVALID_INPUT", message: problem, retryable: false } },
            { status: 409 }
          );
        }
      }
    } catch (err) {
      // A failed precondition read is not a reason to write blind.
      return failure(err);
    }
  }

  try {
    const result = await postSaveSettings(client, { company, ...body.value });
    return NextResponse.json({ status: "ok", revision: result.revision, data: result.data });
  } catch (err) {
    return failure(err);
  }
}

export async function PUT(request: NextRequest) {
  const session = await requireSession(request);
  if (session instanceof NextResponse) return session;

  const orgId = orgIdFromSession(session);
  const actor = await getOrgMemberForSession(session);
  const forbidden = requireOrgAdminResponse(actor, orgId ?? "");
  if (forbidden) return forbidden;

  const company = await orgCompanyForSession(session);
  if (!company) {
    return NextResponse.json(
      { error: "No ERPNext company is mapped to this organization." },
      { status: 503 }
    );
  }

  let raw: unknown;
  try {
    raw = await request.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON" }, { status: 400 });
  }

  const body = validateEntitlementsBody(raw);
  if (!body.ok) return NextResponse.json({ error: body.error }, { status: body.status });

  // Caller-bound, not the service identity: the extension audits the actor and
  // enforces the Company Admin / reserve-admin gate against the real caller.
  const client = await sessionClient(session);
  if (client instanceof NextResponse) return client;

  try {
    const result = await postSetUserEntitlements(client, { company, ...body.value });
    return NextResponse.json({ status: "ok", revision: result.revision, data: result.data });
  } catch (err) {
    return failure(err);
  }
}

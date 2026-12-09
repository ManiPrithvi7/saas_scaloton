import type { NextRequest } from "next/server";
import { NextResponse } from "next/server";
import { isPostgresStoreEnabled } from "@/lib/users/db";
import { orgIdFromSessionOrDefault, requireSession } from "@/lib/modules/api-auth";
import { getOrgMemberForSession, requireOrgAdminResponse } from "@/lib/settings/access";
import { orgIdFromSession } from "@/lib/settings/org-context";
import { getOrgErpSettings } from "@/lib/settings/erp-setup";
import { seedDefaultChartOfAccounts } from "@/lib/settings/coa-seed";

/** One-time action: seed the org's custom chart of accounts into ERPNext. */
export async function POST(request: NextRequest) {
  const session = await requireSession(request);
  if (session instanceof NextResponse) return session;

  const orgId = orgIdFromSession(session) ?? orgIdFromSessionOrDefault(session);
  const actor = await getOrgMemberForSession(session);
  const forbidden = requireOrgAdminResponse(actor, orgId);
  if (forbidden) return forbidden;

  if (!isPostgresStoreEnabled()) {
    return NextResponse.json({ error: "DATABASE_URL required" }, { status: 503 });
  }

  const settings = await getOrgErpSettings(orgId);
  if (!settings.companyName?.trim()) {
    return NextResponse.json(
      { error: "Set and save your company name in ERP setup before seeding accounts" },
      { status: 400 }
    );
  }

  try {
    const result = await seedDefaultChartOfAccounts(settings);
    return NextResponse.json({ result });
  } catch (err) {
    const message = err instanceof Error ? err.message : "Seeding failed";
    return NextResponse.json({ error: message }, { status: 400 });
  }
}

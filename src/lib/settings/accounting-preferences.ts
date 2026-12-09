import { Prisma } from "@prisma/client";
import ERPNextClient from "@/lib/erpnext/client-factory";
import { isPostgresStoreEnabled, prisma } from "@/lib/users/db";
import { getOrgErpSettings } from "@/lib/settings/erp-setup";
import type { OrgAccountingPreferences } from "@/lib/settings/erp-setup-shared";

export type { OrgAccountingPreferences } from "@/lib/settings/erp-setup-shared";

const DEFAULTS: OrgAccountingPreferences = {
  enableEInvoicing: false,
  enableEWayBill: false,
  trackMultiCurrency: false,
  bankFormat: "hdfc",
};

function parseOrgSettings(raw: unknown): { accounting?: OrgAccountingPreferences } {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return {};
  return raw as { accounting?: OrgAccountingPreferences };
}

export async function getOrgAccountingPreferences(
  orgId: string
): Promise<OrgAccountingPreferences> {
  if (!isPostgresStoreEnabled()) return { ...DEFAULTS };
  const org = await prisma.organization.findUnique({
    where: { id: orgId },
    select: { settings: true },
  });
  if (!org) return { ...DEFAULTS };
  const stored = parseOrgSettings(org.settings).accounting ?? {};
  return { ...DEFAULTS, ...stored };
}

export async function saveOrgAccountingPreferences(
  orgId: string,
  patch: OrgAccountingPreferences
): Promise<OrgAccountingPreferences> {
  if (!isPostgresStoreEnabled()) {
    throw new Error("DATABASE_URL required for accounting preferences");
  }

  const org = await prisma.organization.findUnique({
    where: { id: orgId },
    select: { settings: true },
  });
  if (!org) throw new Error("Organization not found");

  const current = parseOrgSettings(org.settings);
  const accounting: OrgAccountingPreferences = {
    ...(current.accounting ?? {}),
    ...patch,
  };

  await prisma.organization.update({
    where: { id: orgId },
    data: {
      settings: {
        ...(typeof org.settings === "object" && org.settings && !Array.isArray(org.settings)
          ? (org.settings as Record<string, unknown>)
          : {}),
        accounting,
      } as Prisma.InputJsonValue,
    },
  });

  await syncPreferencesToErp(orgId, accounting);
  return accounting;
}

/** Best-effort sync of preference defaults to the ERPNext Company master. */
async function syncPreferencesToErp(
  orgId: string,
  prefs: OrgAccountingPreferences
): Promise<void> {
  try {
    const erp = await getOrgErpSettings(orgId);
    const company = erp.companyName?.trim();
    if (!company) return;

    const payload: Record<string, unknown> = {};
    if (prefs.defaultBankAccount?.trim()) {
      payload.default_bank_account = prefs.defaultBankAccount.trim();
    }
    if (Object.keys(payload).length === 0) return;

    await ERPNextClient.update("Company", company, payload);
  } catch (err) {
    console.error("[accounting-preferences] ERPNext sync failed:", err);
  }
}

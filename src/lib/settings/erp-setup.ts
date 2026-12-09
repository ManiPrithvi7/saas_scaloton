import { randomBytes } from "node:crypto";
import axios from "axios";
import { Prisma } from "@prisma/client";
import ERPNextClient from "@/lib/erpnext/client-factory";
import { isPostgresStoreEnabled, prisma } from "@/lib/users/db";
import { createERPNextUser, syncErpnextUserRoles } from "@/lib/team/erpnext-sync";
import type { OrgErpSettings } from "@/lib/settings/erp-setup-shared";

export type { OrgErpSettings } from "@/lib/settings/erp-setup-shared";
export { LINK_SETUP_HINTS } from "@/lib/settings/erp-setup-shared";

const DEFAULTS: OrgErpSettings = {
  country: "India",
  defaultCurrency: "INR",
  defaultPriceList: "Standard Selling",
  defaultCustomerGroup: "Commercial",
  defaultTerritory: "All Territories",
};

function parseOrgSettings(raw: unknown): { erp?: OrgErpSettings } {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return {};
  return raw as { erp?: OrgErpSettings };
}

export async function getOrgErpSettings(orgId: string): Promise<OrgErpSettings> {
  if (!isPostgresStoreEnabled()) return { ...DEFAULTS };
  const org = await prisma.organization.findUnique({
    where: { id: orgId },
    select: { settings: true, name: true },
  });
  if (!org) return { ...DEFAULTS };
  const stored = parseOrgSettings(org.settings).erp ?? {};
  return {
    ...DEFAULTS,
    companyName: stored.companyName ?? org.name,
    ...stored,
  };
}

export async function saveOrgErpSettings(
  orgId: string,
  patch: OrgErpSettings
): Promise<OrgErpSettings> {
  if (!isPostgresStoreEnabled()) {
    throw new Error("DATABASE_URL required for ERP setup settings");
  }

  const org = await prisma.organization.findUnique({
    where: { id: orgId },
    select: { settings: true },
  });
  if (!org) throw new Error("Organization not found");

  const current = parseOrgSettings(org.settings);
  const erp: OrgErpSettings = {
    ...(current.erp ?? {}),
    ...patch,
  };

  await prisma.organization.update({
    where: { id: orgId },
    data: {
      settings: {
        ...(typeof org.settings === "object" && org.settings && !Array.isArray(org.settings)
          ? (org.settings as Record<string, unknown>)
          : {}),
        erp,
      } as Prisma.InputJsonValue,
    },
  });

  await provisionErpMasters(erp);
  // Company settings are the moment the tenant becomes real, so attempt the full
  // ERP bootstrap synchronously. The function records failure instead of throwing:
  // a settings save must not be lost because ERPNext is briefly unavailable.
  await ensureTenantErpBootstrap(orgId);
  return erp;
}

function isDuplicateError(err: unknown): boolean {
  if (axios.isAxiosError(err)) {
    const status = err.response?.status;
    if (status === 409) return true;
    const body = err.response?.data as { errors?: { type?: string }[]; exception?: string };
    if (body?.errors?.some((e) => e.type === "DuplicateEntryError")) return true;
    const text = JSON.stringify(body ?? err.message);
    return /duplicate|already exists/i.test(text);
  }
  const msg = err instanceof Error ? err.message : String(err);
  return /duplicate|already exists|DuplicateEntryError/i.test(msg);
}

async function ensureDoc(
  doctype: string,
  name: string,
  payload: Record<string, unknown>
): Promise<string> {
  try {
    const created = await ERPNextClient.create<{ name?: string }>(doctype, payload);
    return String(created?.name ?? name);
  } catch (err) {
    if (!isDuplicateError(err)) throw err;
    return name;
  }
}

/** Create missing ERPNext master records from org setup (idempotent). */
export async function provisionErpMasters(settings: OrgErpSettings): Promise<void> {
  const currency = settings.defaultCurrency?.trim() || DEFAULTS.defaultCurrency!;
  const country = settings.country?.trim() || DEFAULTS.country!;

  if (settings.defaultCustomerGroup?.trim()) {
    const name = settings.defaultCustomerGroup.trim();
    await ensureDoc("Customer Group", name, { customer_group_name: name });
  }

  if (settings.defaultTerritory?.trim()) {
    const name = settings.defaultTerritory.trim();
    await ensureDoc("Territory", name, { territory_name: name });
  }

  if (settings.defaultPriceList?.trim()) {
    const name = settings.defaultPriceList.trim();
    await ensureDoc("Price List", name, {
      price_list_name: name,
      currency,
      selling: 1,
    });
  }

  const companyName = settings.companyName?.trim();
  if (companyName) {
    await ensureDoc("Warehouse Type", "Transit", { name: "Transit" });
    const abbr =
      settings.companyAbbr?.trim() ||
      companyName
        .replace(/[^a-zA-Z0-9]/g, "")
        .slice(0, 4)
        .toUpperCase() ||
      "CO";
    try {
      await ensureDoc("Company", companyName, {
        company_name: companyName,
        abbr,
        default_currency: currency,
        country,
      });
    } catch (err) {
      console.error("[erp-setup] Company creation failed:", err);
    }
  }
}

export type TenantErpBootstrapStep =
  | "company"
  | "owner_user"
  | "user_permission"
  | "reserve_settings";

export type TenantErpBootstrapState = {
  status: "complete" | "pending" | "failed";
  company: string | null;
  completedSteps: TenantErpBootstrapStep[];
  pendingSteps: TenantErpBootstrapStep[];
  error?: string;
  updatedAt: string;
};

const BOOTSTRAP_SETTINGS_KEY = "erpBootstrap";

function isNotFound(err: unknown): boolean {
  return axios.isAxiosError(err) && err.response?.status === 404;
}

function isMissingDoctypeError(err: unknown): boolean {
  const text = axios.isAxiosError(err)
    ? JSON.stringify(err.response?.data ?? err.message)
    : err instanceof Error
      ? err.message
      : String(err);
  return /could not find doctype|doctype .* not found|no such doctype/i.test(text);
}

async function writeBootstrapState(
  orgId: string,
  state: TenantErpBootstrapState
): Promise<void> {
  const org = await prisma.organization.findUnique({
    where: { id: orgId },
    select: { settings: true },
  });
  if (!org) return;
  const base =
    typeof org.settings === "object" && org.settings && !Array.isArray(org.settings)
      ? (org.settings as Record<string, unknown>)
      : {};
  await prisma.organization.update({
    where: { id: orgId },
    data: {
      settings: {
        ...base,
        [BOOTSTRAP_SETTINGS_KEY]: state,
      } as Prisma.InputJsonValue,
    },
  });
}

export async function getTenantErpBootstrapState(
  orgId: string
): Promise<TenantErpBootstrapState | null> {
  if (!isPostgresStoreEnabled()) return null;
  const org = await prisma.organization.findUnique({
    where: { id: orgId },
    select: { settings: true },
  });
  if (!org || typeof org.settings !== "object" || !org.settings || Array.isArray(org.settings)) {
    return null;
  }
  const raw = (org.settings as Record<string, unknown>)[BOOTSTRAP_SETTINGS_KEY];
  return raw && typeof raw === "object" ? (raw as TenantErpBootstrapState) : null;
}

async function ensureCompanyUserPermission(user: string, company: string): Promise<void> {
  const { data } = await ERPNextClient.list<{ name?: string }>("User Permission", {
    fields: ["name"],
    filters: [
      ["user", "=", user],
      ["allow", "=", "Company"],
      ["for_value", "=", company],
    ],
    limit_page_length: 1,
  });
  if (data.length > 0) return;

  try {
    await ERPNextClient.create("User Permission", {
      user,
      allow: "Company",
      for_value: company,
      apply_to_all_doctypes: 1,
      is_default: 1,
    });
  } catch (err) {
    if (!isDuplicateError(err)) throw err;
  }
}

async function ensureReserveSettings(company: string): Promise<void> {
  try {
    await ERPNextClient.get("Reserve Settings", company);
    return;
  } catch (err) {
    if (!isNotFound(err)) throw err;
  }

  try {
    await ERPNextClient.create("Reserve Settings", { company, enabled: 0 });
  } catch (err) {
    if (!isDuplicateError(err)) throw err;
  }
}

/**
 * Idempotent tenant bootstrap for Contract v2.
 *
 * Ensures the Company, the owner's ERPNext User with the scoped Company Admin
 * profile, that user's Company `User Permission`, and an inactive `Reserve
 * Settings` document with zero memberships. It records a durable retry state on
 * the organization instead of silently leaving a half-provisioned tenant.
 */
export async function ensureTenantErpBootstrap(orgId: string): Promise<TenantErpBootstrapState> {
  const updatedAt = new Date().toISOString();
  const completedSteps: TenantErpBootstrapStep[] = [];
  const pendingSteps: TenantErpBootstrapStep[] = [];
  let company: string | null = null;

  if (!isPostgresStoreEnabled()) {
    return {
      status: "pending",
      company: null,
      completedSteps,
      pendingSteps: ["company", "owner_user", "user_permission", "reserve_settings"],
      error: "DATABASE_URL is not configured",
      updatedAt,
    };
  }

  try {
    const org = await prisma.organization.findUnique({
      where: { id: orgId },
      select: { id: true, name: true, ownerId: true },
    });
    if (!org) throw new Error("Organization not found");

    const erp = await getOrgErpSettings(orgId);
    company = erp.companyName?.trim() || org.name.trim();
    if (!company) throw new Error("Organization has no company name");

    await provisionErpMasters(erp);
    await ERPNextClient.get("Company", company);
    completedSteps.push("company");

    const owner = await prisma.user.findUnique({ where: { id: org.ownerId } });
    const member = await prisma.teamMember.findFirst({
      where: { orgId, userId: org.ownerId },
    });
    const email = (owner?.email ?? member?.email ?? "").trim().toLowerCase();
    if (!email) throw new Error("Organization owner has no email address");
    const name = (owner?.name ?? member?.name ?? email).trim();

    let erpUserId = (
      member?.erpnextUserId?.trim() ||
      owner?.erpnextUserId?.trim() ||
      email
    ).trim();
    let userExists = true;
    try {
      await ERPNextClient.get("User", erpUserId);
    } catch (err) {
      if (!isNotFound(err)) throw err;
      userExists = false;
    }
    if (userExists) {
      // An existing user is aligned, never recreated: the owner may already have
      // ERPNext history and unmanaged roles.
      await syncErpnextUserRoles(erpUserId, "org_admin");
    } else {
      const created = await createERPNextUser({
        userId: org.ownerId,
        name,
        email,
        password: `${randomBytes(18).toString("base64url")}?aA1`,
        role: "org_admin",
      });
      erpUserId = created.erpnextUserId;
    }
    await prisma.user
      .update({ where: { id: org.ownerId }, data: { erpnextUserId: erpUserId } })
      .catch(() => undefined);
    if (member) {
      await prisma.teamMember.update({
        where: { id: member.id },
        data: { erpnextUserId: erpUserId },
      });
    }
    completedSteps.push("owner_user");

    await ensureCompanyUserPermission(erpUserId, company);
    completedSteps.push("user_permission");

    try {
      await ensureReserveSettings(company);
      completedSteps.push("reserve_settings");
    } catch (err) {
      // The reserve extension is a separate deployment. Its absence is recorded as
      // pending, not as a broken tenant.
      if (!isMissingDoctypeError(err)) throw err;
      pendingSteps.push("reserve_settings");
    }

    const state: TenantErpBootstrapState = {
      status: pendingSteps.length > 0 ? "pending" : "complete",
      company,
      completedSteps,
      pendingSteps,
      updatedAt,
    };
    await writeBootstrapState(orgId, state);
    return state;
  } catch (err) {
    const state: TenantErpBootstrapState = {
      status: "failed",
      company,
      completedSteps,
      pendingSteps,
      error: err instanceof Error ? err.message : String(err),
      updatedAt,
    };
    try {
      await writeBootstrapState(orgId, state);
    } catch (writeErr) {
      console.error("[erp-setup] could not persist bootstrap state:", writeErr);
    }
    console.error("[erp-setup] tenant bootstrap failed:", err);
    return state;
  }
}

export function mergeErpDefaultsForDoctype(
  doctype: string,
  erp: OrgErpSettings
): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  const company = erp.companyName?.trim();

  if (company) out.company = company;
  if (erp.defaultCurrency?.trim()) out.default_currency = erp.defaultCurrency.trim();

  if (doctype === "Customer") {
    if (erp.defaultCustomerGroup?.trim()) out.customer_group = erp.defaultCustomerGroup.trim();
    if (erp.defaultTerritory?.trim()) out.territory = erp.defaultTerritory.trim();
  }

  if (["Customer", "Quotation", "Sales Order", "Sales Invoice"].includes(doctype)) {
    if (erp.defaultPriceList?.trim()) out.selling_price_list = erp.defaultPriceList.trim();
  }

  if (erp.defaultBankAccount?.trim() && ["Customer", "Company"].includes(doctype)) {
    out.default_bank_account = erp.defaultBankAccount.trim();
  }

  return out;
}

export function getErpSetupFieldLabel(field: keyof OrgErpSettings): string {
  const labels: Record<keyof OrgErpSettings, string> = {
    companyName: "Company name",
    companyAbbr: "Company abbreviation",
    country: "Country",
    defaultCurrency: "Default currency",
    defaultPriceList: "Default price list",
    defaultCustomerGroup: "Default customer group",
    defaultTerritory: "Default territory",
    defaultBankAccount: "Default bank account",
  };
  return labels[field];
}

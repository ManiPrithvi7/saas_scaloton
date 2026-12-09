import { isOrgAdminOrManager, isOrgRole } from "@/lib/team/roles";

export type SettingsSection =
  | "modules"
  | "doctypes"
  | "custom-modules"
  | "workflows"
  | "team"
  | "integrations"
  | "general"
  | "accounting-preferences"
  | "reserves"
  | "security";

const ADMIN_SECTIONS: SettingsSection[] = [
  "modules",
  "doctypes",
  "custom-modules",
  "workflows",
  "integrations",
  "general",
  "accounting-preferences",
  "reserves",
  "security",
];

export function isOrgAdmin(role: string | undefined | null): boolean {
  return role === "org_admin";
}

export function isOrgAdminOrManagerRole(role: string | undefined | null): boolean {
  return isOrgAdminOrManager(role ?? undefined);
}

export function canAccessSettingsSection(
  orgRole: string | undefined | null,
  section: SettingsSection
): boolean {
  if (!orgRole || !isOrgRole(orgRole)) return false;
  if (section === "team") return isOrgAdminOrManager(orgRole);
  if (ADMIN_SECTIONS.includes(section)) return orgRole === "org_admin";
  return false;
}

export function getDefaultSettingsPath(orgRole: string | undefined | null): string {
  if (orgRole === "org_admin") return "/dashboard/settings/modules";
  if (orgRole === "manager") return "/dashboard/settings/team";
  return "/dashboard";
}

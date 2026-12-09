"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import type { ModuleHub } from "@/lib/erpnext/module-hubs";
import { getDoctypesForModuleHub } from "@/lib/erpnext/module-nav";
import type { ModuleRegistry } from "@/lib/erpnext/module-registry";
import { buildDocHref } from "@/lib/erpnext/slugs";
import { ModuleIcon } from "@/components/admin/ModuleIcon";

type DynamicSidebarProps = {
  initialRegistry: ModuleRegistry;
  hubs: ModuleHub[];
  showSettingsLink?: boolean;
  /** Icon-rail mode: labels and the per-module DocType sub-nav are hidden. */
  collapsed?: boolean;
};

export function DynamicSidebar({
  initialRegistry,
  hubs,
  showSettingsLink = false,
  collapsed = false,
}: DynamicSidebarProps) {
  const pathname = usePathname();

  const moduleLinks = [
    { href: "/dashboard", label: "Home", isCustom: false, icon: undefined as string | undefined },
    {
      href: "/dashboard/assistant",
      label: "AI Assistant",
      isCustom: false,
      icon: "Sparkles" as string | undefined,
    },
    { href: "/dashboard/board", label: "Board", isCustom: false, icon: undefined as string | undefined },
    ...hubs.map((hub) => ({
      href: `/dashboard/${hub.slug}`,
      label: hub.label,
      isCustom: hub.isCustom,
      icon: hub.icon,
    })),
  ];

  const activeHub = hubs.find(
    (hub) =>
      pathname === `/dashboard/${hub.slug}` || pathname.startsWith(`/dashboard/${hub.slug}/`)
  );

  const activeDoctypes = activeHub
    ? getDoctypesForModuleHub(initialRegistry, activeHub.slug)
    : [];

  return (
    <nav className="flex-1 overflow-y-auto py-2">
      {!collapsed && (
        <div className="px-4 pt-2 pb-1 text-[10px] font-semibold uppercase tracking-[0.8px] text-[var(--text-tertiary)]">
          Modules
        </div>
      )}
      {moduleLinks.map((item) => {
        const active =
          item.href === "/dashboard"
            ? pathname === "/dashboard"
            : pathname === item.href || pathname.startsWith(`${item.href}/`);
        return (
          <Link
            key={item.href}
            href={item.href}
            title={collapsed ? item.label : undefined}
            className={`mx-2 my-[1px] flex items-center gap-2 rounded-[var(--radius-sm)] py-2 text-[13px] hover:bg-[var(--surface-2)] hover:text-[var(--text-primary)] ${
              collapsed ? "justify-center px-0" : "px-3"
            } ${
              active
                ? "bg-[var(--surface-2)] text-[var(--text-primary)] font-medium"
                : "text-[var(--text-secondary)]"
            }`}
          >
            {item.href === "/dashboard" ? (
              <span className="text-sm w-5 text-center opacity-80">•</span>
            ) : (
              <ModuleIcon name={item.icon} className="h-4 w-4 shrink-0 opacity-80" />
            )}
            {!collapsed && <span className="flex-1">{item.label}</span>}
            {!collapsed && item.isCustom && (
              <span className="text-[9px] font-semibold uppercase tracking-wide text-[var(--text-tertiary)] bg-[var(--surface-2)] px-1.5 py-0.5 rounded">
                Custom
              </span>
            )}
          </Link>
        );
      })}

      {showSettingsLink && (
        <Link
          href="/dashboard/settings"
          title={collapsed ? "Settings" : undefined}
          className={`mx-2 my-[1px] flex items-center gap-2 rounded-[var(--radius-sm)] py-2 text-[13px] hover:bg-[var(--surface-2)] hover:text-[var(--text-primary)] ${
            collapsed ? "justify-center px-0" : "px-3"
          } ${
            pathname.startsWith("/dashboard/settings")
              ? "bg-[var(--surface-2)] text-[var(--text-primary)] font-medium"
              : "text-[var(--text-secondary)]"
          }`}
        >
          <span className="text-sm w-5 text-center opacity-80">◫</span>
          {!collapsed && <span className="flex-1">Settings</span>}
        </Link>
      )}

      {!collapsed && activeHub && activeDoctypes.length > 0 && (
        <>
          <div className="px-4 pt-4 pb-1 text-[10px] font-semibold uppercase tracking-[0.8px] text-[var(--text-tertiary)]">
            {activeHub.label}
          </div>
          {activeDoctypes.map((dt) => {
            const href = buildDocHref(activeHub.slug, dt.slug);
            const dtActive = pathname === href || pathname.startsWith(`${href}/`);
            return (
              <Link
                key={dt.name}
                href={href}
                className={`mx-2 my-[1px] flex items-center gap-2 rounded-[var(--radius-sm)] px-3 py-2 pl-8 text-[12.5px] hover:bg-[var(--surface-2)] hover:text-[var(--text-primary)] ${
                  dtActive
                    ? "bg-[var(--surface-2)] text-[var(--text-primary)] font-medium"
                    : "text-[var(--text-secondary)]"
                }`}
              >
                {dt.label}
              </Link>
            );
          })}
        </>
      )}
    </nav>
  );
}

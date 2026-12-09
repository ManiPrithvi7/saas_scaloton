"use client";

import { useEffect, useState } from "react";
import { usePathname } from "next/navigation";
import { LogOut, PanelLeftClose, PanelLeftOpen } from "lucide-react";
import { DynamicSidebar } from "@/components/dashboard/DynamicSidebar";
import { SettingsNavSections } from "@/components/settings/SettingsNav";
import type { ModuleHub } from "@/lib/erpnext/module-hubs";
import type { ModuleRegistry } from "@/lib/erpnext/module-registry";

const COLLAPSE_KEY = "flowos:sidebar:collapsed";

type DashboardSidebarProps = {
  initialRegistry: ModuleRegistry;
  hubs: ModuleHub[];
  showSettingsLink: boolean;
  orgRole: string | null | undefined;
  userEmail: string;
};

export function DashboardSidebar({
  initialRegistry,
  hubs,
  showSettingsLink,
  orgRole,
  userEmail,
}: DashboardSidebarProps) {
  const pathname = usePathname();
  const [collapsed, setCollapsed] = useState(false);

  useEffect(() => {
    setCollapsed(localStorage.getItem(COLLAPSE_KEY) === "1");
  }, []);

  const toggle = () => {
    setCollapsed((prev) => {
      const next = !prev;
      localStorage.setItem(COLLAPSE_KEY, next ? "1" : "0");
      return next;
    });
  };

  const inSettings = pathname === "/dashboard/settings" || pathname.startsWith("/dashboard/settings/");

  return (
    <aside
      className={`${
        collapsed ? "w-[56px]" : "w-[240px]"
      } shrink-0 bg-[var(--surface)] border-r border-[var(--border)] flex flex-col overflow-hidden transition-[width] duration-150`}
    >
      <div
        className={`h-[52px] flex items-center gap-2 border-b border-[var(--border)] ${
          collapsed ? "justify-center px-1" : "px-4"
        }`}
      >
        <div className="h-7 w-7 shrink-0 rounded-[7px] bg-[var(--accent)] text-white flex items-center justify-center text-[13px] font-bold tracking-[-0.5px]">
          F
        </div>
        {!collapsed && (
          <div className="flex items-center gap-2 min-w-0 flex-1">
            <span
              className="font-semibold text-[17px] tracking-[-0.3px]"
              style={{ fontFamily: "var(--font-display)" }}
            >
              FlowOS
            </span>
            <span className="text-[9px] font-semibold bg-[var(--ai-light)] text-[var(--ai)] px-1.5 py-[1px] rounded">
              AI
            </span>
          </div>
        )}
        <button
          type="button"
          onClick={toggle}
          aria-expanded={!collapsed}
          aria-label={collapsed ? "Expand sidebar" : "Collapse sidebar"}
          className="shrink-0 h-7 w-7 flex items-center justify-center rounded-[var(--radius-sm)] text-[var(--text-secondary)] hover:bg-[var(--surface-2)] hover:text-[var(--text-primary)]"
        >
          {collapsed ? (
            <PanelLeftOpen className="h-4 w-4" />
          ) : (
            <PanelLeftClose className="h-4 w-4" />
          )}
        </button>
      </div>

      {!collapsed && (
        <div className="px-3 py-2 border-b border-[var(--border)]">
          <div className="relative">
            <span className="absolute left-2 top-1/2 -translate-y-1/2 text-[var(--text-tertiary)] text-xs">
              ⌕
            </span>
            <input className="fo-input pl-7" placeholder="Search…" />
          </div>
        </div>
      )}

      <DynamicSidebar
        initialRegistry={initialRegistry}
        hubs={hubs}
        showSettingsLink={showSettingsLink}
        collapsed={collapsed}
      />

      {inSettings && showSettingsLink && (
        <div className="border-t border-[var(--border)] pt-1">
          <SettingsNavSections orgRole={orgRole} collapsed={collapsed} />
        </div>
      )}

      <div className="border-t border-[var(--border)] p-3 mt-auto">
        <div
          className={`flex items-center gap-2 rounded-[var(--radius-sm)] px-2 py-2 hover:bg-[var(--surface-2)] ${
            collapsed ? "flex-col" : ""
          }`}
        >
          <div
            className="h-7 w-7 shrink-0 rounded-full bg-gradient-to-br from-indigo-400 to-purple-600 text-white flex items-center justify-center text-[11px] font-semibold"
            title={userEmail}
          >
            {String(userEmail).slice(0, 1).toUpperCase()}
          </div>
          {!collapsed && (
            <div className="min-w-0 flex-1">
              <div className="text-[12.5px] font-medium truncate">{userEmail}</div>
              <div className="text-[11px] text-[var(--text-tertiary)]">Signed in</div>
            </div>
          )}
          {collapsed ? (
            <a
              href="/api/auth/signout"
              aria-label="Sign out"
              title="Sign out"
              className="flex h-6 w-6 items-center justify-center text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
            >
              <LogOut className="h-3.5 w-3.5" />
            </a>
          ) : (
            <a
              href="/api/auth/signout"
              className="text-[11.5px] font-medium text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
            >
              Sign out
            </a>
          )}
        </div>
      </div>
    </aside>
  );
}

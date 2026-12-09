"use client";

import { useState } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import {
  canAccessSettingsSection,
  type SettingsSection,
} from "@/lib/settings/access-shared";
import { Accordion } from "@/components/ui/Accordion";

type NavItem = {
  id: SettingsSection;
  label: string;
  href: string;
  icon: string;
};

type NavGroup = {
  id: string;
  label: string;
  items: NavItem[];
};

const GROUPS: NavGroup[] = [
  {
    id: "organization",
    label: "Organization",
    items: [
      { id: "general", label: "ERP setup", href: "/dashboard/settings/general", icon: "⚙" },
      {
        id: "accounting-preferences",
        label: "Accounting Preferences",
        href: "/dashboard/settings/accounting-preferences",
        icon: "⚖",
      },
      {
        id: "reserves",
        label: "Reserve governance",
        href: "/dashboard/settings/reserves",
        icon: "▦",
      },
    ],
  },
  {
    id: "customization",
    label: "Setup & Customization",
    items: [
      { id: "modules", label: "Modules", href: "/dashboard/settings/modules", icon: "⊞" },
      {
        id: "workflows",
        label: "Workflows",
        href: "/dashboard/settings/workflows",
        icon: "⇄",
      },
    ],
  },
  {
    id: "users",
    label: "Users & Roles",
    items: [{ id: "team", label: "Team", href: "/dashboard/settings/team", icon: "👥" }],
  },
];

function isItemActive(pathname: string, href: string): boolean {
  return pathname === href || pathname.startsWith(`${href}/`);
}

type SettingsNavSectionsProps = {
  orgRole: string | null | undefined;
  /** Icon-rail mode: sections flatten to icon-only links. */
  collapsed?: boolean;
};

/**
 * Settings sections, rendered inside the dashboard sidebar while the user is in
 * Settings — there is no second nav column.
 *
 * Accordion open state is route-derived: the group containing the active route
 * is always expanded. Other groups can be opened manually.
 */
export function SettingsNavSections({ orgRole, collapsed = false }: SettingsNavSectionsProps) {
  const pathname = usePathname();

  const groups = GROUPS.map((g) => ({
    ...g,
    items: g.items.filter((it) => canAccessSettingsSection(orgRole, it.id)),
  })).filter((g) => g.items.length > 0);

  const [manualOpen, setManualOpen] = useState<Record<string, boolean>>({});

  if (collapsed) {
    const items = groups.flatMap((g) => g.items);
    if (items.length === 0) return null;
    return (
      <nav className="pb-2" aria-label="Settings sections">
        {items.map((item) => {
          const active = isItemActive(pathname, item.href);
          return (
            <Link
              key={item.id}
              href={item.href}
              title={item.label}
              aria-current={active ? "page" : undefined}
              className={`mx-2 my-[1px] flex items-center justify-center rounded-[var(--radius-sm)] py-2 text-[13px] hover:bg-[var(--surface-2)] hover:text-[var(--text-primary)] ${
                active
                  ? "bg-[var(--surface-2)] text-[var(--text-primary)]"
                  : "text-[var(--text-secondary)]"
              }`}
            >
              <span aria-hidden="true" className="text-center text-sm opacity-80">
                {item.icon}
              </span>
            </Link>
          );
        })}
      </nav>
    );
  }

  if (groups.length === 0) return null;

  return (
    <nav className="space-y-1 pb-2" aria-label="Settings sections">
      {groups.map((group) => {
        const activeGroup = group.items.some((it) => isItemActive(pathname, it.href));
        const open = activeGroup || Boolean(manualOpen[group.id]);
        return (
          <Accordion
            key={group.id}
            title={group.label}
            open={open}
            onToggle={() => {
              if (activeGroup) return; // active group stays expanded
              setManualOpen((prev) => ({ ...prev, [group.id]: !open }));
            }}
          >
            {group.items.map((item) => {
              const active = isItemActive(pathname, item.href);
              return (
                <Link
                  key={item.id}
                  href={item.href}
                  aria-current={active ? "page" : undefined}
                  className={`mx-2 my-[1px] flex items-center gap-2 rounded-[var(--radius-sm)] px-3 py-2 text-[13px] hover:bg-[var(--surface-2)] hover:text-[var(--text-primary)] ${
                    active
                      ? "bg-[var(--surface-2)] font-medium text-[var(--text-primary)]"
                      : "text-[var(--text-secondary)]"
                  }`}
                >
                  <span aria-hidden="true" className="w-5 text-center text-sm opacity-80">
                    {item.icon}
                  </span>
                  <span className="flex-1">{item.label}</span>
                </Link>
              );
            })}
          </Accordion>
        );
      })}
    </nav>
  );
}

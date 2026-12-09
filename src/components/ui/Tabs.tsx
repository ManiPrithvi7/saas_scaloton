"use client";

import { useCallback, useRef } from "react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";

export type TabItem = {
  id: string;
  label: string;
  disabled?: boolean;
  /** Explains a disabled tab; surfaced as the tab's tooltip. */
  title?: string;
};

/**
 * Keeps the active tab in `?tab=` so an entity screen can be bookmarked or
 * shared on the exact tab the admin was working on.
 */
export function useUrlTab(tabs: TabItem[], fallbackId: string): [string, (id: string) => void] {
  const router = useRouter();
  const pathname = usePathname();
  const searchParams = useSearchParams();

  const requested = searchParams.get("tab");
  const active =
    requested && tabs.some((t) => t.id === requested && !t.disabled)
      ? requested
      : (tabs.find((t) => !t.disabled)?.id ?? fallbackId);

  const select = useCallback(
    (id: string) => {
      const next = new URLSearchParams(searchParams.toString());
      if (id === tabs[0]?.id) next.delete("tab");
      else next.set("tab", id);
      const query = next.toString();
      router.replace(query ? `${pathname}?${query}` : pathname, { scroll: false });
    },
    [pathname, router, searchParams, tabs]
  );

  return [active, select];
}

/** `baseId` is one `useId()` shared by the tablist and its panels so the ARIA ids match. */
export function Tabs({
  tabs,
  value,
  onChange,
  label,
  baseId,
}: {
  tabs: TabItem[];
  value: string;
  onChange: (id: string) => void;
  label: string;
  baseId: string;
}) {
  const refs = useRef<Record<string, HTMLButtonElement | null>>({});

  const move = (from: string, step: 1 | -1 | "first" | "last") => {
    const enabled = tabs.filter((t) => !t.disabled);
    if (enabled.length === 0) return;
    const index = enabled.findIndex((t) => t.id === from);
    const next =
      step === "first"
        ? enabled[0]
        : step === "last"
          ? enabled[enabled.length - 1]
          : enabled[(index + step + enabled.length) % enabled.length];
    if (!next) return;
    onChange(next.id);
    refs.current[next.id]?.focus();
  };

  return (
    <div role="tablist" aria-label={label} className="flex gap-1 border-b border-[var(--border)]">
      {tabs.map((tab) => {
        const selected = tab.id === value;
        return (
          <button
            key={tab.id}
            ref={(el) => {
              refs.current[tab.id] = el;
            }}
            type="button"
            role="tab"
            id={`${baseId}-tab-${tab.id}`}
            aria-selected={selected}
            aria-controls={`${baseId}-panel-${tab.id}`}
            disabled={tab.disabled}
            title={tab.title}
            tabIndex={selected ? 0 : -1}
            onClick={() => onChange(tab.id)}
            onKeyDown={(e) => {
              if (e.key === "ArrowRight") {
                e.preventDefault();
                move(tab.id, 1);
              } else if (e.key === "ArrowLeft") {
                e.preventDefault();
                move(tab.id, -1);
              } else if (e.key === "Home") {
                e.preventDefault();
                move(tab.id, "first");
              } else if (e.key === "End") {
                e.preventDefault();
                move(tab.id, "last");
              }
            }}
            className={`-mb-px border-b-2 px-3 py-2 text-sm font-medium transition-colors disabled:cursor-not-allowed disabled:opacity-40 ${
              selected
                ? "border-[var(--accent)] text-[var(--text-primary)]"
                : "border-transparent text-[var(--text-tertiary)] hover:text-[var(--text-secondary)]"
            }`}
          >
            {tab.label}
          </button>
        );
      })}
    </div>
  );
}

export function TabPanel({
  id,
  active,
  baseId,
  children,
}: {
  id: string;
  active: boolean;
  baseId: string;
  children: React.ReactNode;
}) {
  if (!active) return null;
  return (
    <div
      role="tabpanel"
      id={`${baseId}-panel-${id}`}
      aria-labelledby={`${baseId}-tab-${id}`}
      tabIndex={0}
      className="space-y-4 pt-4"
    >
      {children}
    </div>
  );
}

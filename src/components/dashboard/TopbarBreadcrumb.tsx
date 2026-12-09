"use client";

import { usePathname } from "next/navigation";

type HubLabel = { slug: string; label: string };

/**
 * Lightweight context line in the top header. Derives the current area label
 * from the route (no new data source): Home, Settings, or the active module.
 */
export function TopbarBreadcrumb({ hubs }: { hubs: HubLabel[] }) {
  const pathname = usePathname();
  const segments = pathname.split("/").filter(Boolean); // ["dashboard", ...]
  const first = segments[1];

  let label = "Home";
  if (first === "settings") label = "Settings";
  else if (first === "admin") label = "Admin";
  else if (first === "assistant") label = "AI Assistant";
  else if (first) {
    label = hubs.find((h) => h.slug === first)?.label ?? prettify(first);
  }

  return (
    <nav aria-label="Breadcrumb" className="flex-1 text-[13px] text-[var(--text-tertiary)]">
      <span className="text-[var(--text-secondary)]">{label}</span>
    </nav>
  );
}

function prettify(slug: string): string {
  return slug
    .split("-")
    .map((s) => s.charAt(0).toUpperCase() + s.slice(1))
    .join(" ");
}

"use client";

import Link from "next/link";
import type { ReactNode } from "react";

export type DocActionMenuItem =
  | { type: "link"; label: string; href: string }
  | { type: "button"; label: string; onClick: () => void; danger?: boolean; warning?: boolean };

type DocActionsMenuProps = {
  items: DocActionMenuItem[];
  label?: ReactNode;
  summaryClassName?: string;
};

export function DocActionsMenu({
  items,
  label = "Actions",
  summaryClassName = "cursor-pointer rounded-[var(--radius-sm)] border border-[var(--border)] bg-[var(--surface)] px-2 py-1 text-xs font-medium text-[var(--text-secondary)] hover:bg-[var(--surface-2)]",
}: DocActionsMenuProps) {
  if (items.length === 0) return null;

  return (
    <details className="relative inline-block text-left [&_summary::-webkit-details-marker]:hidden">
      <summary className={summaryClassName}>{label}</summary>
      <div className="absolute right-0 z-50 mt-1 min-w-[10rem] rounded-[var(--radius)] border border-[var(--border)] bg-[var(--surface)] py-1 shadow-[var(--shadow-md)]">
        {items.map((item) => {
          if (item.type === "link") {
            return (
              <Link
                key={item.label}
                href={item.href}
                className="block px-3 py-1.5 text-sm text-[var(--text-primary)] hover:bg-[var(--surface-2)]"
              >
                {item.label}
              </Link>
            );
          }
          const tone = item.danger
            ? "text-[var(--danger)] hover:bg-[var(--danger-bg)]"
            : item.warning
              ? "text-[var(--warning)] hover:bg-[var(--warning-bg)]"
              : "text-[var(--text-primary)] hover:bg-[var(--surface-2)]";
          return (
            <button
              key={item.label}
              type="button"
              className={`block w-full px-3 py-1.5 text-left text-sm ${tone}`}
              onClick={item.onClick}
            >
              {item.label}
            </button>
          );
        })}
      </div>
    </details>
  );
}

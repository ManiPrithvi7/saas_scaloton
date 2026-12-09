"use client";

import { suggestions, type Suggestion } from "@/lib/assistant/mock-data";

/** Quick-action chips (icon + label) shown beneath the composer on the empty state. */
export function SuggestionChips({
  onSelect,
}: {
  onSelect: (suggestion: Suggestion) => void;
}) {
  return (
    <div className="flex flex-wrap justify-center gap-2">
      {suggestions.map((s) => {
        const Icon = s.icon;
        return (
          <button
            key={s.action}
            type="button"
            onClick={() => onSelect(s)}
            className="inline-flex items-center gap-1.5 rounded-full border border-[var(--border)] bg-[var(--surface)] px-3 py-1.5 text-[12.5px] text-[var(--text-secondary)] transition-colors hover:border-[var(--border-strong)] hover:bg-[var(--surface-2)] hover:text-[var(--text-primary)]"
          >
            <Icon className="h-3.5 w-3.5 text-[var(--ai)]" aria-hidden />
            {s.label}
          </button>
        );
      })}
    </div>
  );
}

"use client";

import { useEffect, useId, useMemo, useRef, useState } from "react";

export type SearchSelectOption = { value: string; label: string };
export type SearchSelectGroup = { group: string; options: SearchSelectOption[] };

type SearchSelectProps = {
  /** Grouped option list. Flattened for search, grouped for browsing. */
  groups: SearchSelectGroup[];
  value: string;
  onChange: (value: string) => void;
  placeholder?: string;
  /** Shown when the query matches nothing. */
  emptyLabel?: string;
  className?: string;
};

type FlatOption = SearchSelectOption & { group: string };

function flatten(groups: SearchSelectGroup[]): FlatOption[] {
  return groups.flatMap((g) => g.options.map((o) => ({ ...o, group: g.group })));
}

/**
 * Searchable single-select for lists too long for a native <select>.
 * Keyboard model matches LinkFieldSearch: arrows move the highlight, Enter
 * commits, Escape closes.
 */
export function SearchSelect({
  groups,
  value,
  onChange,
  placeholder = "Search…",
  emptyLabel = "No matches",
  className,
}: SearchSelectProps) {
  const [open, setOpen] = useState(false);
  const [q, setQ] = useState("");
  const [highlight, setHighlight] = useState(0);
  const wrapRef = useRef<HTMLDivElement>(null);
  const listboxId = useId();

  const all = useMemo(() => flatten(groups), [groups]);

  const selected = all.find((o) => o.value === value);

  const matches = useMemo(() => {
    const term = q.trim().toLowerCase();
    if (!term) return all;
    return all.filter(
      (o) =>
        o.label.toLowerCase().includes(term) ||
        o.value.toLowerCase().includes(term) ||
        o.group.toLowerCase().includes(term)
    );
  }, [all, q]);

  useEffect(() => {
    setHighlight(0);
  }, [q]);

  useEffect(() => {
    const onDoc = (e: MouseEvent) => {
      if (wrapRef.current && !wrapRef.current.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener("mousedown", onDoc);
    return () => document.removeEventListener("mousedown", onDoc);
  }, []);

  const pick = (v: string) => {
    onChange(v);
    setOpen(false);
    setQ("");
  };

  const onKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === "Escape") {
      e.preventDefault();
      setOpen(false);
      setQ("");
      return;
    }
    if (e.key === "ArrowDown") {
      e.preventDefault();
      setOpen(true);
      setHighlight((h) => Math.min(h + 1, matches.length - 1));
      return;
    }
    if (e.key === "ArrowUp") {
      e.preventDefault();
      setHighlight((h) => Math.max(h - 1, 0));
      return;
    }
    if (e.key === "Enter" && open && matches[highlight]) {
      e.preventDefault();
      pick(matches[highlight].value);
    }
  };

  return (
    <div ref={wrapRef} className={`relative ${className ?? ""}`}>
      <input
        type="text"
        autoComplete="off"
        role="combobox"
        aria-expanded={open}
        aria-controls={listboxId}
        aria-autocomplete="list"
        value={open ? q : (selected?.label ?? value)}
        placeholder={placeholder}
        onFocus={() => {
          setOpen(true);
          setQ("");
        }}
        onChange={(e) => {
          setQ(e.target.value);
          if (!open) setOpen(true);
        }}
        onKeyDown={onKeyDown}
        className="fo-input w-full min-w-[160px] truncate"
      />
      {open && (
        <div
          id={listboxId}
          role="listbox"
          className="absolute z-50 mt-1 max-h-64 w-full min-w-[240px] overflow-auto rounded-[var(--radius)] border border-[var(--border)] bg-[var(--surface)] shadow-[var(--shadow-md)]"
        >
          {matches.length === 0 ? (
            <div className="px-3 py-2 text-xs text-[var(--text-tertiary)]">{emptyLabel}</div>
          ) : (
            matches.map((o, idx) => (
              <button
                key={`${o.group}-${o.value}`}
                type="button"
                role="option"
                aria-selected={idx === highlight}
                title={o.value}
                onMouseDown={(e) => e.preventDefault()}
                onMouseEnter={() => setHighlight(idx)}
                onClick={() => pick(o.value)}
                className={`flex w-full items-baseline gap-2 px-3 py-1.5 text-left text-sm hover:bg-[var(--surface-2)] ${
                  idx === highlight ? "bg-[var(--surface-2)]" : ""
                }`}
              >
                <span className="flex-1 truncate text-[var(--text-primary)]">{o.label}</span>
                <span className="shrink-0 text-[10px] uppercase tracking-wide text-[var(--text-tertiary)]">
                  {o.group}
                </span>
              </button>
            ))
          )}
        </div>
      )}
    </div>
  );
}

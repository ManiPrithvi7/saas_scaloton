"use client";

import { useMemo, useState } from "react";
import type { DocField } from "@/types/erpnext-meta";
import { fieldDisplayName } from "@/lib/ux/terms";
import { reorder } from "@/components/settings/use-entity-config";

type DragSource = { kind: "available"; fieldname: string } | { kind: "visible"; index: number };

type FieldDualListProps = {
  /** Candidate fields, in ERP order. */
  fields: DocField[];
  value: string[];
  onChange: (next: string[]) => void;
  label: string;
  hint?: string;
  availableHeading: string;
  selectedHeading: string;
  /** Saved ids that the ERP no longer reports — shown, never dropped. */
  unmatched?: string[];
  /** Fieldnames the ERP always lists; kept in place so rows stay clickable. */
  pinned?: string[];
  disabled?: boolean;
};

export function FieldDualList({
  fields,
  value,
  onChange,
  label,
  hint,
  availableHeading,
  selectedHeading,
  unmatched = [],
  pinned = [],
  disabled,
}: FieldDualListProps) {
  const [query, setQuery] = useState("");
  const [drag, setDrag] = useState<DragSource | null>(null);
  const [status, setStatus] = useState("");

  const byName = useMemo(() => new Map(fields.map((f) => [f.fieldname, f])), [fields]);
  const selectedSet = useMemo(() => new Set(value), [value]);
  const needle = query.trim().toLowerCase();

  const available = useMemo(
    () =>
      fields.filter((f) => {
        if (selectedSet.has(f.fieldname)) return false;
        if (!needle) return true;
        return (
          fieldDisplayName(f).toLowerCase().includes(needle) ||
          f.fieldname.toLowerCase().includes(needle)
        );
      }),
    [fields, selectedSet, needle]
  );
  const shown = useMemo(
    () => value.filter((id) => byName.has(id) || unmatched.includes(id)),
    [value, byName, unmatched]
  );

  /** A list with entries always starts with the pinned id: the ERP default does, and rows need it. */
  const commit = (next: string[], message: string) => {
    const withPinned = next.length && pinned.length && !next.includes(pinned[0]) ? [pinned[0], ...next] : next;
    onChange(withPinned);
    setStatus(message);
  };

  const nameOf = (id: string) => {
    const f = byName.get(id);
    return f ? fieldDisplayName(f) : id;
  };

  const add = (fieldname: string) => {
    commit([...value, fieldname], `${nameOf(fieldname)} added. ${value.length + 1} of ${fields.length} fields shown.`);
  };

  const remove = (id: string) => {
    commit(
      value.filter((x) => x !== id),
      `${nameOf(id)} removed. ${Math.max(value.length - 1, 0)} of ${fields.length} fields shown.`
    );
  };

  const move = (index: number, to: number) => {
    const id = value[index];
    if (!id) return;
    const next = reorder(value, index, to);
    onChange(next);
    setStatus(`${nameOf(id)} moved to position ${next.indexOf(id) + 1}.`);
  };

  const dropOn = (index: number) => {
    if (!drag) return;
    if (drag.kind === "available") {
      if (value.includes(drag.fieldname)) return;
      commit(
        [...value.slice(0, index), drag.fieldname, ...value.slice(index)],
        `${nameOf(drag.fieldname)} moved to position ${index + 1}.`
      );
    } else if (drag.index !== index) {
      move(drag.index, index);
    }
    setDrag(null);
  };

  return (
    <div>
      <div className="mb-1 flex flex-wrap items-baseline justify-between gap-2">
        <h3 className="text-sm font-medium text-[var(--text-primary)]">{label}</h3>
        {hint ? <p className="text-xs text-[var(--text-tertiary)]">{hint}</p> : null}
      </div>

      <label className="mb-2 block max-w-sm">
        <span className="sr-only">Search fields</span>
        <input
          type="search"
          className="fo-input w-full text-sm"
          placeholder="Search fields…"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
        />
      </label>

      <div className="grid gap-3 md:grid-cols-2">
        <div className="flex min-h-0 flex-col border border-[var(--border)] rounded-[var(--radius-md)]">
          <div className="flex items-center justify-between border-b border-[var(--border)] px-3 py-2 text-[11px] font-medium uppercase tracking-wide text-[var(--text-tertiary)]">
            <span>{availableHeading}</span>
            <span>{available.length}</span>
          </div>
          <ul className="max-h-72 divide-y divide-[var(--border)] overflow-y-auto">
            {available.map((f) => (
              <li key={f.fieldname}>
                <button
                  type="button"
                  disabled={disabled}
                  draggable={!disabled}
                  onDragStart={() => setDrag({ kind: "available", fieldname: f.fieldname })}
                  onDragEnd={() => setDrag(null)}
                  onClick={() => add(f.fieldname)}
                  className="flex w-full items-center justify-between gap-2 px-3 py-2 text-left text-sm hover:bg-[var(--surface-2)] disabled:opacity-50"
                >
                  <span className="min-w-0">
                    <span className="block truncate text-[var(--text-primary)]">{fieldDisplayName(f)}</span>
                    <span className="block text-[11px] text-[var(--text-tertiary)]">
                      {pinned.includes(f.fieldname) ? "always shown" : "click to add"}
                    </span>
                  </span>
                  <span aria-hidden className="shrink-0 text-[var(--text-tertiary)]">
                    +
                  </span>
                </button>
              </li>
            ))}
            {available.length === 0 ? (
              <li className="px-3 py-6 text-center text-xs text-[var(--text-tertiary)]">
                {fields.length === 0 ? "No fields loaded yet." : "Nothing left to add."}
              </li>
            ) : null}
          </ul>
        </div>

        <div
          className="flex min-h-0 flex-col border border-[var(--border)] rounded-[var(--radius-md)]"
          onDragOver={(e) => {
            if (drag) e.preventDefault();
          }}
          onDrop={() => dropOn(value.length)}
        >
          <div className="flex items-center justify-between border-b border-[var(--border)] px-3 py-2 text-[11px] font-medium uppercase tracking-wide text-[var(--text-tertiary)]">
            <span>{selectedHeading}</span>
            <span>{value.length}</span>
          </div>
          <ol className="max-h-72 divide-y divide-[var(--border)] overflow-y-auto">
            {shown.map((id, index) => {
              const isPinned = pinned.includes(id);
              const known = byName.has(id);
              const name = nameOf(id);
              return (
                <li
                  key={id}
                  tabIndex={disabled ? -1 : 0}
                  draggable={!disabled}
                  onDragStart={() => setDrag({ kind: "visible", index })}
                  onDragEnd={() => setDrag(null)}
                  onDragOver={(e) => {
                    if (drag) e.preventDefault();
                  }}
                  onDrop={(e) => {
                    e.stopPropagation();
                    dropOn(index);
                  }}
                  onKeyDown={(e) => {
                    if (!e.altKey) return;
                    if (e.key === "ArrowUp") {
                      e.preventDefault();
                      move(index, index - 1);
                    } else if (e.key === "ArrowDown") {
                      e.preventDefault();
                      move(index, index + 1);
                    }
                  }}
                  className="flex items-center justify-between gap-2 px-3 py-2 text-sm bg-[var(--surface)]"
                >
                  <span className="min-w-0">
                    <span className="block truncate text-[var(--text-primary)]">{name}</span>
                    <span className="block text-[11px] text-[var(--text-tertiary)]">
                      {known ? null : "not in your ERP right now · kept as saved"}
                      {isPinned ? "always first" : null}
                    </span>
                  </span>
                  <span className="flex shrink-0 items-center gap-1">
                    <button
                      type="button"
                      className="fo-btn px-1.5 py-0.5 text-xs disabled:opacity-40"
                      disabled={disabled || index === 0}
                      onClick={() => move(index, index - 1)}
                      aria-label={`Move ${name} up`}
                    >
                      ↑
                    </button>
                    <button
                      type="button"
                      className="fo-btn px-1.5 py-0.5 text-xs disabled:opacity-40"
                      disabled={disabled || index === shown.length - 1}
                      onClick={() => move(index, index + 1)}
                      aria-label={`Move ${name} down`}
                    >
                      ↓
                    </button>
                    <button
                      type="button"
                      className="fo-btn px-1.5 py-0.5 text-xs disabled:opacity-40"
                      disabled={disabled || isPinned}
                      title={isPinned ? "This field is always in the list" : undefined}
                      onClick={() => remove(id)}
                      aria-label={`Remove ${name} from ${selectedHeading}`}
                    >
                      ✕
                    </button>
                  </span>
                </li>
              );
            })}
            {shown.length === 0 ? (
              <li className="px-3 py-6 text-center text-xs text-[var(--text-tertiary)]">
                Nothing selected — your ERP decides for now.
              </li>
            ) : null}
          </ol>
        </div>
      </div>

      <p aria-live="polite" className="mt-2 min-h-[16px] text-xs text-[var(--text-secondary)]">
        {status}
      </p>
    </div>
  );
}

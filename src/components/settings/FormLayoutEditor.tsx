"use client";

import { useMemo, useState } from "react";
import { ModuleIcon } from "@/components/admin/ModuleIcon";
import {
  applySectionOrder,
  groupFieldsIntoSections,
  type SectionGroup,
} from "@/lib/erpnext/field-layout";
import type { DocField } from "@/types/erpnext-meta";
import { fieldDisplayName } from "@/lib/ux/terms";

type FormLayoutEditorProps = {
  /** Every field in ERP order, layout included: sections are read from it. */
  fields: DocField[];
  hiddenFields: string[];
  onToggleHidden: (fieldname: string, hide: boolean) => void;
  requiredFieldNames: Set<string>;
  sectionOrder: string[];
  onSectionOrderChange: (next: string[]) => void;
  /** Hidden ids the ERP no longer reports — shown as their own row, never dropped. */
  unmatched?: string[];
  disabled?: boolean;
};

/** Field chip with the eye toggle: hidden fields stay in place, dimmed. */
function FieldChip({
  field,
  hidden,
  required,
  onToggle,
  disabled,
}: {
  field: DocField;
  hidden: boolean;
  required: boolean;
  onToggle: (hide: boolean) => void;
  disabled?: boolean;
}) {
  const name = fieldDisplayName(field);
  return (
    <li
      className={`flex items-center justify-between gap-2 rounded-[var(--radius-sm)] border px-2 py-1.5 text-xs ${
        hidden
          ? "border-dashed border-[var(--border)] bg-transparent text-[var(--text-tertiary)]"
          : "border-[var(--border)] bg-[var(--surface-2)] text-[var(--text-primary)]"
      }`}
    >
      <span className="min-w-0 truncate" title={hidden ? `${name} is hidden` : name}>
        {name}
        {required ? <span className="ml-1 text-[var(--danger)]">*</span> : null}
      </span>
      <button
        type="button"
        disabled={disabled || required}
        aria-pressed={!hidden}
        aria-label={`${hidden ? "Show" : "Hide"} ${name} on the form`}
        title={
          required
            ? "Required fields must stay on the form, or documents cannot be saved"
            : hidden
              ? "Show on the form"
              : "Hide from the form"
        }
        onClick={() => onToggle(!hidden)}
        className="shrink-0 rounded p-0.5 hover:bg-[var(--accent)]/10 disabled:cursor-not-allowed disabled:opacity-40"
      >
        <ModuleIcon name={hidden ? "EyeOff" : "Eye"} className="h-3.5 w-3.5" />
      </button>
    </li>
  );
}

export function FormLayoutEditor({
  fields,
  hiddenFields,
  onToggleHidden,
  requiredFieldNames,
  sectionOrder,
  onSectionOrderChange,
  unmatched = [],
  disabled,
}: FormLayoutEditorProps) {
  const [status, setStatus] = useState("");
  const [dragFrom, setDragFrom] = useState<number | null>(null);

  const hidden = useMemo(() => new Set(hiddenFields), [hiddenFields]);
  const allFields = useMemo(() => new Map(fields.map((f) => [f.fieldname, f])), [fields]);
  const nameOf = (id: string) => {
    const f = allFields.get(id);
    return f ? fieldDisplayName(f) : id;
  };

  const groups = useMemo(
    () => applySectionOrder(groupFieldsIntoSections(fields), sectionOrder),
    [fields, sectionOrder]
  );

  const chipFields = (g: SectionGroup) => [...g.left, ...g.right];

  /** Re-derive the persisted Section Break ids from the visible group order. */
  const commitOrder = (next: SectionGroup[], moved: SectionGroup) => {
    onSectionOrderChange(next.filter((g) => g.id).map((g) => g.id as string));
    setStatus(`${moved.label ?? moved.id ?? "Section"} is now section ${next.indexOf(moved) + 1}.`);
  };

  const moveSection = (from: number, to: number) => {
    if (to < 0 || to >= groups.length) return;
    if (!groups[to]?.id) return; // the locked "Top of form" group cannot be displaced
    const next = [...groups];
    const [item] = next.splice(from, 1);
    if (!item) return;
    next.splice(to, 0, item);
    commitOrder(next, item);
  };

  const orderedIds = useMemo(() => groups.filter((g) => g.id).map((g) => g.id as string), [groups]);

  return (
    <div>
      <div className="mb-1 flex flex-wrap items-baseline justify-between gap-2">
        <h3 className="text-sm font-medium text-[var(--text-primary)]">Fields on the form</h3>
        <p className="text-xs text-[var(--text-tertiary)]">
          Turn a field off to keep it off the create and detail screens for everyone in your company.
        </p>
      </div>

      <ul className="space-y-2">
        {groups.map((g, index) => {
          const chips = chipFields(g);
          const lockable = Boolean(g.id);
          return (
            <li
              key={g.id ?? "__top"}
              draggable={lockable && !disabled}
              onDragStart={() => setDragFrom(index)}
              onDragEnd={() => setDragFrom(null)}
              onDragOver={(e) => {
                if (dragFrom !== null && lockable) e.preventDefault();
              }}
              onDrop={(e) => {
                e.stopPropagation();
                if (dragFrom !== null && lockable) moveSection(dragFrom, index);
                setDragFrom(null);
              }}
              className="border border-[var(--border)] rounded-[var(--radius-md)] p-3"
            >
              <div className="mb-2 flex items-center justify-between gap-2">
                <h4 className="flex min-w-0 items-center gap-2 text-sm font-medium text-[var(--text-primary)]">
                  {lockable ? (
                    <span aria-hidden className="shrink-0 cursor-grab text-[var(--text-tertiary)]">
                      <ModuleIcon name="GripVertical" className="h-3.5 w-3.5" />
                    </span>
                  ) : null}
                  <span className="truncate">{g.label ?? "Top of form"}</span>
                  {g.id ? null : (
                    <span className="shrink-0 rounded-full border border-[var(--border)] px-1.5 py-0.5 text-[10px] text-[var(--text-tertiary)]">
                      always first
                    </span>
                  )}
                </h4>
                {lockable ? (
                  <span className="flex shrink-0 items-center gap-1">
                    <button
                      type="button"
                      className="fo-btn px-1.5 py-0.5 text-xs disabled:opacity-40"
                      disabled={disabled || index === 0 || !groups[index - 1]?.id}
                      onClick={() => moveSection(index, index - 1)}
                      aria-label={`Move ${g.label ?? "section"} up`}
                    >
                      ↑
                    </button>
                    <button
                      type="button"
                      className="fo-btn px-1.5 py-0.5 text-xs disabled:opacity-40"
                      disabled={disabled || index === groups.length - 1}
                      onClick={() => moveSection(index, index + 1)}
                      aria-label={`Move ${g.label ?? "section"} down`}
                    >
                      ↓
                    </button>
                  </span>
                ) : null}
              </div>

              <ul className="grid gap-1.5 sm:grid-cols-2 lg:grid-cols-3">
                {chips.map((f) => (
                  <FieldChip
                    key={f.fieldname}
                    field={f}
                    hidden={hidden.has(f.fieldname)}
                    required={requiredFieldNames.has(f.fieldname)}
                    disabled={disabled}
                    onToggle={(hide) => {
                      onToggleHidden(f.fieldname, hide);
                      setStatus(`${fieldDisplayName(f)} ${hide ? "hidden from" : "shown on"} the form.`);
                    }}
                  />
                ))}
                {chips.length === 0 ? (
                  <li className="text-xs text-[var(--text-tertiary)]">
                    This section holds headings and buttons only.
                  </li>
                ) : null}
              </ul>
            </li>
          );
        })}
      </ul>

      {unmatched.length ? (
        <p className="mt-2 text-xs text-[var(--text-tertiary)]">
          Also kept from your saved settings: {unmatched.map(nameOf).join(", ")} — your ERP does not
          report these fields right now, and nothing was removed.
        </p>
      ) : null}

      <p className="mt-2 text-[11px] text-[var(--text-tertiary)]">
        Sections themselves come from your ERP, so this screen can order them but not create them.
      </p>
      <p aria-live="polite" className="mt-1 min-h-[16px] text-xs text-[var(--text-secondary)]">
        {status}
      </p>
      {orderedIds.length <= 1 ? (
        <p className="text-[11px] text-[var(--text-tertiary)]">
          This form has one section, so there is nothing to reorder.
        </p>
      ) : null}
    </div>
  );
}

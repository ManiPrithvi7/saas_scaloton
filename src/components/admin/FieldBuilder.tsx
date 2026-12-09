"use client";

import { Fragment, useEffect, useState } from "react";
import type {
  FieldImpact,
  FieldLinkFilter,
  FieldSchema,
  FieldSchemaEntry,
  FieldSchemaType,
} from "@/types/custom-module";
import { ANCHOR_FIELDNAMES, newFieldId, parseFieldSchema } from "@/types/custom-module";
import type { LinkTargetOption } from "@/lib/modules/link-targets";
import { SearchSelect, type SearchSelectGroup, type SearchSelectOption } from "@/components/ui/SearchSelect";

const SCALAR_TYPES: FieldSchemaType[] = [
  "text",
  "number",
  "select",
  "link",
  "date",
  "checkbox",
  "textarea",
  "currency",
];

/** Frappe keeps a Table in its own child DocType, so nothing nests a second level down. */
const TYPES_BY_DEPTH: FieldSchemaType[][] = [[...SCALAR_TYPES, "table"], SCALAR_TYPES];

function labelToFieldname(label: string): string {
  return label
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "_")
    .replace(/^_+|_+$/g, "");
}

/**
 * Deriving the fieldname from the label stops once the field is live in ERPNext, where changing it
 * costs a new column plus a value copy. That should be deliberate, not a side effect of fixing a
 * typo in the label.
 */
function isAutoNamed(entry: FieldSchemaEntry): boolean {
  return !entry.publishedName && (entry.name === labelToFieldname(entry.label) || entry.name === "");
}

function isAnchor(entry: FieldSchemaEntry): boolean {
  return ANCHOR_FIELDNAMES.has(entry.name);
}

function isRenamed(entry: FieldSchemaEntry): boolean {
  return Boolean(entry.publishedName && entry.publishedName !== entry.name);
}

function anchorRow(): FieldSchemaEntry {
  return { id: newFieldId(), name: "code", label: "Code", type: "text", required: true };
}

/** Every record is named from one field, and publish sets `autoname: "field:code"`. */
function withAnchor(fields: FieldSchema): FieldSchema {
  return fields.some((f) => ANCHOR_FIELDNAMES.has(f.name)) ? fields : [anchorRow(), ...fields];
}

type FieldTableProps = {
  entries: FieldSchemaEntry[];
  depth: 0 | 1;
  impact: FieldImpact;
  expanded: Set<string>;
  onToggle: (id: string) => void;
  linkTargetGroups: SearchSelectGroup[];
  linkTargets: LinkTargetOption[];
  onChange: (next: FieldSchemaEntry[]) => void;
};

/** Only "+ filter" is offered once another field exists to filter against. */
function LinkFilterEditor({
  filters,
  sourceFields,
  onChange,
}: {
  filters: FieldLinkFilter[];
  sourceFields: string[];
  onChange: (next: FieldLinkFilter[]) => void;
}) {
  if (sourceFields.length === 0) return null;
  return (
    <div className="space-y-1">
      {filters.map((f, i) => (
        <div key={i} className="flex items-center gap-1">
          <select
            className="fo-input w-full min-w-[90px] text-xs"
            value={f.field}
            onChange={(e) => onChange(filters.map((row, j) => (j === i ? { ...row, field: e.target.value } : row)))}
          >
            <option value="">this field…</option>
            {sourceFields.map((name) => (
              <option key={name} value={name}>
                {name}
              </option>
            ))}
          </select>
          <span className="text-xs text-[var(--text-tertiary)]">=</span>
          <input
            className="fo-input w-full min-w-[90px] text-xs"
            placeholder="field on link"
            value={f.targetField}
            onChange={(e) =>
              onChange(filters.map((row, j) => (j === i ? { ...row, targetField: e.target.value } : row)))
            }
          />
          <button
            type="button"
            aria-label="Remove filter"
            className="text-xs text-red-600 hover:text-red-700"
            onClick={() => onChange(filters.filter((_, j) => j !== i))}
          >
            ×
          </button>
        </div>
      ))}
      {!filters.some((f) => !f.field || !f.targetField) ? (
        <button
          type="button"
          className="text-xs text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
          onClick={() => onChange([...filters, { field: sourceFields[0], targetField: "" }])}
        >
          + filter
        </button>
      ) : null}
    </div>
  );
}

function splitFetchFrom(fetchFrom: string | undefined): { link: string; target: string } {
  const sep = fetchFrom?.indexOf(".") ?? -1;
  if (sep <= 0 || !fetchFrom) return { link: "", target: "" };
  return { link: fetchFrom.slice(0, sep), target: fetchFrom.slice(sep + 1) };
}

/** Target fieldname is free text — the builder has no metadata for the linked DocType. */
function FetchFromEditor({
  fetchFrom,
  linkFields,
  onChange,
}: {
  fetchFrom?: string;
  linkFields: { name: string }[];
  onChange: (next: string | undefined) => void;
}) {
  const { link, target } = splitFetchFrom(fetchFrom);
  if (linkFields.length === 0 && !link) return null;
  return (
    <div className="flex items-center gap-1">
      <span className="text-xs text-[var(--text-tertiary)]">from</span>
      <select
        className="fo-input w-full min-w-[90px] text-xs"
        value={link}
        onChange={(e) => onChange(e.target.value ? `${e.target.value}.${target}` : undefined)}
      >
        <option value="">—</option>
        {linkFields.map((f) => (
          <option key={f.name} value={f.name}>
            {f.name}
          </option>
        ))}
      </select>
      <span className="text-xs text-[var(--text-tertiary)]">.</span>
      <input
        className="fo-input w-full min-w-[90px] text-xs"
        placeholder="field on link"
        value={target}
        disabled={!link}
        onChange={(e) => onChange(`${link}.${e.target.value}`)}
      />
    </div>
  );
}

function FieldTable({
  entries,
  depth,
  impact,
  expanded,
  onToggle,
  linkTargetGroups,
  linkTargets,
  onChange,
}: FieldTableProps) {
  const types = TYPES_BY_DEPTH[depth];

  const replace = (index: number, next: FieldSchemaEntry) => {
    onChange(entries.map((entry, i) => (i === index ? next : entry)));
  };

  const patch = (index: number, change: Partial<FieldSchemaEntry>) => {
    const entry = entries[index];
    const merged: FieldSchemaEntry = { ...entry, ...change };
    if (change.label !== undefined && change.name === undefined && isAutoNamed(entry)) {
      merged.name = labelToFieldname(change.label);
    }
    replace(index, merged);
  };

  const add = () => {
    onChange([
      ...entries,
      { id: newFieldId(), name: `field_${entries.length + 1}`, label: "New Field", type: "text" },
    ]);
  };

  const remove = (index: number) => {
    const entry = entries[index];
    const rows = impact[entry.id] ?? 0;
    if (entry.publishedName && rows > 0) {
      const detail =
        entry.type === "table"
          ? `${rows} nested row${rows === 1 ? "" : "s"} are stored under it`
          : `${rows} record${rows === 1 ? "" : "s"} hold a value`;
      if (
        !window.confirm(
          `"${entry.label}" is live in ERPNext and ${detail}. The data stays in the database — re-adding a field named "${entry.name}" brings it back. Remove it?`
        )
      ) {
        return;
      }
    }
    onChange(entries.filter((_, i) => i !== index));
  };

  const move = (index: number, direction: -1 | 1) => {
    const target = index + direction;
    if (target < 0 || target >= entries.length) return;
    const next = [...entries];
    [next[index], next[target]] = [next[target], next[index]];
    onChange(next);
  };

  const changeType = (index: number, type: FieldSchemaType) => {
    const entry = entries[index];
    const next: FieldSchemaEntry = { ...entry, type };
    // publishedName survives: a fieldtype change is a MODIFY on the same column, not a new field.
    if (type === "table") {
      next.fields = entry.fields ?? [];
      delete next.options;
      delete next.linkFilters;
      delete next.fetchFrom;
    } else {
      delete next.fields;
      delete next.childDoctype;
      // Both describe a link's behaviour, so a field that stops being one cannot keep them.
      if (type !== "link") delete next.linkFilters;
      else delete next.fetchFrom;
    }
    replace(index, next);
  };

  return (
    <div className="overflow-x-auto border border-[var(--border)] rounded-[var(--radius-sm)]">
      <table className="w-full text-sm">
        <thead className="bg-[var(--surface-2)] text-[var(--text-secondary)]">
          <tr>
            <th className="px-3 py-2 text-left font-medium">#</th>
            <th className="px-3 py-2 text-left font-medium">Label</th>
            <th className="px-3 py-2 text-left font-medium">Name</th>
            <th className="px-3 py-2 text-left font-medium">Type</th>
            <th className="px-3 py-2 text-left font-medium">Options / Link to</th>
            <th className="px-3 py-2 text-center font-medium">Req</th>
            <th className="px-3 py-2 text-center font-medium">List</th>
            <th className="px-3 py-2 text-right font-medium">Actions</th>
          </tr>
        </thead>
        <tbody>
          {entries.map((field, index) => {
            const anchor = isAnchor(field);
            const rows = impact[field.id] ?? 0;
            const innerCount = (field.fields ?? []).length;
            return (
              <Fragment key={field.id}>
                <tr className="border-t border-[var(--border)] align-top">
                  <td className="px-3 py-2 text-[var(--text-tertiary)]">{index + 1}</td>
                  <td className="px-3 py-2">
                    <input
                      className="fo-input w-full min-w-[120px]"
                      value={field.label}
                      onChange={(e) => patch(index, { label: e.target.value })}
                    />
                  </td>
                  <td className="px-3 py-2">
                    <input
                      className="fo-input w-full min-w-[100px] font-mono text-xs disabled:opacity-60"
                      value={field.name}
                      title={
                        anchor
                          ? "Record names are built from this field, so it cannot be renamed"
                          : isAutoNamed(field)
                            ? "Follows the label until you edit it"
                            : undefined
                      }
                      disabled={anchor}
                      onChange={(e) => patch(index, { name: e.target.value.trim().toLowerCase() })}
                    />
                    {isRenamed(field) ? (
                      <p className="mt-1 text-[11px] text-amber-700">
                        Renaming <span className="font-mono">{field.publishedName}</span>
                        {rows > 0 ? ` and copying ${rows} value${rows === 1 ? "" : "s"}` : ""}
                      </p>
                    ) : null}
                  </td>
                  <td className="px-3 py-2">
                    <select
                      className="fo-input w-full min-w-[100px]"
                      value={field.type}
                      onChange={(e) => changeType(index, e.target.value as FieldSchemaType)}
                    >
                      {types.map((t) => (
                        <option key={t} value={t}>
                          {t}
                        </option>
                      ))}
                    </select>
                  </td>
                  <td className="px-3 py-2">
                    <div className="space-y-2">
                      {field.type === "table" ? (
                        <div className="space-y-1">
                          <p className="text-xs text-[var(--text-secondary)]">
                            {field.childDoctype ? (
                              <>
                                Child DocType <span className="font-mono text-[11px]">{field.childDoctype}</span>
                              </>
                            ) : (
                              "Gets its own child DocType on publish"
                            )}
                          </p>
                          {innerCount === 0 ? (
                            <p className="text-[11px] text-red-600">Add at least one field to the nested object.</p>
                          ) : null}
                          <button
                            type="button"
                            className="text-xs text-[var(--text-secondary)] underline hover:text-[var(--text-primary)]"
                            onClick={() => onToggle(field.id)}
                          >
                            {expanded.has(field.id) ? "Hide" : "Edit"} {innerCount} inner field
                            {innerCount === 1 ? "" : "s"}
                          </button>
                        </div>
                      ) : field.type === "link" ? (
                        linkTargets.length > 0 ? (
                          <div className="flex items-center gap-1">
                            <SearchSelect
                              groups={linkTargetGroups}
                              value={field.options ?? ""}
                              onChange={(v) => patch(index, { options: v })}
                              placeholder="Search DocType…"
                              emptyLabel="No DocType matches"
                              className="min-w-[160px] flex-1"
                            />
                            {field.options ? (
                              <button
                                type="button"
                                aria-label="Clear link target"
                                onClick={() => patch(index, { options: "" })}
                                className="shrink-0 px-1 text-xs text-[var(--text-tertiary)] hover:text-[var(--text-primary)]"
                              >
                                ✕
                              </button>
                            ) : null}
                          </div>
                        ) : (
                          <input
                            className="fo-input w-full min-w-[120px]"
                            placeholder="Customer"
                            value={field.options ?? ""}
                            onChange={(e) => patch(index, { options: e.target.value })}
                          />
                        )
                      ) : (
                        <input
                          className="fo-input w-full min-w-[120px]"
                          placeholder={field.type === "select" ? "A\\nB" : "—"}
                          value={field.options ?? ""}
                          disabled={field.type !== "select"}
                          onChange={(e) => patch(index, { options: e.target.value })}
                        />
                      )}

                      {field.type === "link" ? (
                        <LinkFilterEditor
                          filters={field.linkFilters ?? []}
                          sourceFields={entries.filter((f) => f.id !== field.id && f.name).map((f) => f.name)}
                          onChange={(linkFilters) => patch(index, { linkFilters })}
                        />
                      ) : field.type !== "table" ? (
                        <FetchFromEditor
                          fetchFrom={field.fetchFrom}
                          linkFields={entries.filter((f) => f.type === "link" && f.id !== field.id)}
                          onChange={(fetchFrom) => patch(index, { fetchFrom })}
                        />
                      ) : null}
                    </div>
                  </td>
                  <td className="px-3 py-2 text-center">
                    <input
                      type="checkbox"
                      checked={Boolean(field.required) && !field.fetchFrom}
                      disabled={anchor || Boolean(field.fetchFrom)}
                      onChange={(e) => patch(index, { required: e.target.checked })}
                    />
                  </td>
                  <td className="px-3 py-2 text-center">
                    <input
                      type="checkbox"
                      checked={Boolean(field.inListView)}
                      onChange={(e) => patch(index, { inListView: e.target.checked })}
                    />
                  </td>
                  <td className="px-3 py-2 text-right whitespace-nowrap">
                    <button
                      type="button"
                      className="text-xs text-[var(--text-secondary)] hover:text-[var(--text-primary)] mr-2"
                      onClick={() => move(index, -1)}
                      disabled={index === 0}
                    >
                      ↑
                    </button>
                    <button
                      type="button"
                      className="text-xs text-[var(--text-secondary)] hover:text-[var(--text-primary)] mr-2"
                      onClick={() => move(index, 1)}
                      disabled={index === entries.length - 1}
                    >
                      ↓
                    </button>
                    <button
                      type="button"
                      className="text-xs text-red-600 hover:text-red-700 disabled:opacity-40"
                      title={anchor ? "Required for naming records" : undefined}
                      onClick={() => remove(index)}
                      disabled={anchor}
                    >
                      Remove
                    </button>
                  </td>
                </tr>
                {field.type === "table" && expanded.has(field.id) ? (
                  <tr className="border-t border-[var(--border)] bg-[var(--surface-2)]">
                    <td colSpan={8} className="px-3 py-3">
                      <p className="mb-2 text-xs font-medium text-[var(--text-secondary)]">
                        Fields inside &ldquo;{field.label}&rdquo;
                      </p>
                      <FieldTable
                        entries={field.fields ?? []}
                        depth={1}
                        impact={impact}
                        expanded={expanded}
                        onToggle={onToggle}
                        linkTargetGroups={linkTargetGroups}
                        linkTargets={linkTargets}
                        onChange={(fields) => patch(index, { fields })}
                      />
                    </td>
                  </tr>
                ) : null}
              </Fragment>
            );
          })}
        </tbody>
      </table>
      <div className="border-t border-[var(--border)] px-3 py-2">
        <button type="button" className="fo-btn fo-btn-secondary text-xs" onClick={add}>
          + {depth === 0 ? "Add Field" : "Add inner field"}
        </button>
      </div>
    </div>
  );
}

type FieldBuilderProps = {
  initialFields?: FieldSchema;
  onChange: (fields: FieldSchema) => void;
  /** DocTypes available for Link field targets (core + custom modules). */
  linkTargets?: LinkTargetOption[];
  impact?: FieldImpact;
};

function groupLinkTargets(targets: LinkTargetOption[]): SearchSelectGroup[] {
  const groups = new Map<string, SearchSelectOption[]>();
  for (const target of targets) {
    const list = groups.get(target.group) ?? [];
    list.push({ value: target.value, label: target.label });
    groups.set(target.group, list);
  }
  return [...groups.entries()].map(([group, options]) => ({ group, options }));
}

export function FieldBuilder({
  initialFields = [],
  onChange,
  linkTargets = [],
  impact = {},
}: FieldBuilderProps) {
  const [rows, setRows] = useState<FieldSchema>(() => withAnchor(parseFieldSchema(initialFields)));
  const [expanded, setExpanded] = useState<Set<string>>(() => new Set());

  // The seeded anchor has to reach the form even if the admin changes nothing else.
  useEffect(() => {
    onChange(rows);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const toggle = (id: string) => {
    setExpanded((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const update = (next: FieldSchema) => {
    setRows(next);
    onChange(next);
  };

  return (
    <div className="space-y-3">
      <h3 className="text-sm font-semibold">Fields</h3>

      <FieldTable
        entries={rows}
        depth={0}
        impact={impact}
        expanded={expanded}
        onToggle={toggle}
        linkTargetGroups={groupLinkTargets(linkTargets)}
        linkTargets={linkTargets}
        onChange={update}
      />

      <p className="text-xs text-[var(--text-tertiary)]">
        A <span className="font-mono">table</span> field holds repeating rows and gets its own child DocType in
        ERPNext; a nested object cannot contain another. Renaming a published field copies its values into a new
        column and removing one leaves the column in place, so re-adding the same name brings the stored values back.
      </p>
    </div>
  );
}

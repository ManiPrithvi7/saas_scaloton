"use client";

import { useMemo, useState } from "react";
import { Accordion } from "@/components/ui/Accordion";
import { DefaultValueInput } from "@/components/settings/defaults/DefaultValueInput";
import {
  defaultLinkTarget,
  isDefaultValueField,
} from "@/lib/erpnext/default-value-controls";
import type { EntityDefaults } from "@/components/settings/use-entity-config";
import type { DocField } from "@/types/erpnext-meta";
import { UX_TERMS, fieldDisplayName } from "@/lib/ux/terms";

type DefaultsEditorProps = {
  /** Editable, non-layout fields of the entity. */
  fields: DocField[];
  /** What this screen owns and persists. */
  explicit: EntityDefaults;
  /** Values inherited from company setup; never written by this screen. */
  inherited: EntityDefaults;
  onChange: (next: EntityDefaults) => void;
  doctypeName: string;
};

function display(value: unknown): string {
  if (value === null || value === undefined || value === "") return "empty";
  if (typeof value === "object") return JSON.stringify(value);
  return String(value);
}

export function DefaultsEditor({
  fields,
  explicit,
  inherited,
  onChange,
  doctypeName,
}: DefaultsEditorProps) {
  const [added, setAdded] = useState<string[]>([]);
  const [query, setQuery] = useState("");
  const [showOtherSaved, setShowOtherSaved] = useState(false);

  const byName = useMemo(() => new Map(fields.map((f) => [f.fieldname, f])), [fields]);

  /** Fields a default can actually be chosen for. */
  const editable = useMemo(() => fields.filter(isDefaultValueField), [fields]);

  const setValue = (fieldname: string, value: unknown) => {
    const next = { ...explicit };
    if (value === undefined) delete next[fieldname];
    else next[fieldname] = value;
    onChange(next);
  };

  const editableNames = useMemo(() => new Set(editable.map((f) => f.fieldname)), [editable]);

  // Rows the admin already has an opinion about, plus anything company setup fills in.
  const rowNames = useMemo(() => {
    const names = new Set<string>([
      ...Object.keys(explicit).filter((k) => editableNames.has(k)),
      ...added,
    ]);
    for (const k of Object.keys(inherited)) if (editableNames.has(k)) names.add(k);
    return editable.filter((f) => names.has(f.fieldname)).map((f) => f.fieldname);
  }, [added, editable, editableNames, explicit, inherited]);

  const candidates = useMemo(() => {
    const needle = query.trim().toLowerCase();
    const taken = new Set(rowNames);
    return editable.filter((f) => {
      if (taken.has(f.fieldname)) return false;
      if (!needle) return true;
      return (
        fieldDisplayName(f).toLowerCase().includes(needle) ||
        f.fieldname.toLowerCase().includes(needle)
      );
    });
  }, [editable, query, rowNames]);

  /** Saved keys this screen cannot edit: gone from the ERP, or a type with no input. */
  const orphans = useMemo(() => {
    const out: { fieldname: string; value: unknown; reason: string }[] = [];
    for (const [key, value] of Object.entries(explicit)) {
      const field = byName.get(key);
      if (!field) out.push({ fieldname: key, value, reason: "your ERP does not report this field" });
      else if (!isDefaultValueField(field))
        out.push({ fieldname: key, value, reason: "this kind of value comes from the record itself" });
    }
    return out;
  }, [byName, explicit]);

  return (
    <div className="space-y-4">
      <div>
        <h3 className="text-sm font-medium text-[var(--text-primary)]">{UX_TERMS.defaults}</h3>
        <p className="text-xs text-[var(--text-tertiary)]">
          What a new record starts with, for everyone in your company. Anything you leave alone
          keeps the value your ERP or company setup already provides.
        </p>
      </div>

      {rowNames.length ? (
        <ul className="divide-y divide-[var(--border)] border border-[var(--border)] rounded-[var(--radius-md)]">
          {rowNames.map((fieldname) => {
            const field = byName.get(fieldname);
            if (!field) return null;
            const own = Object.prototype.hasOwnProperty.call(explicit, fieldname);
            const company = Object.prototype.hasOwnProperty.call(inherited, fieldname)
              ? display(inherited[fieldname])
              : null;
            const erpDefault = field.default ? display(field.default) : null;
            const linkTarget = defaultLinkTarget(field);
            return (
              <li key={fieldname} className="grid gap-2 px-3 py-3 sm:grid-cols-[minmax(0,1fr)_minmax(0,1.6fr)]">
                <div className="min-w-0">
                  <span className="block truncate text-sm text-[var(--text-primary)]">
                    {fieldDisplayName(field)}
                  </span>
                  <span className="block text-[11px] text-[var(--text-tertiary)]">
                    {linkTarget ? `from ${linkTarget}` : own ? "you set this" : "not set here"}
                  </span>
                </div>
                <div className="min-w-0 space-y-1">
                  <DefaultValueInput
                    field={field}
                    doctypeName={doctypeName}
                    value={own ? explicit[fieldname] : undefined}
                    onChange={(next) => setValue(fieldname, next)}
                  />
                  {company && !own ? (
                    <p className="text-[11px] text-[var(--text-tertiary)]">
                      Used from company setup: {company}
                    </p>
                  ) : null}
                  {company && own ? (
                    <button
                      type="button"
                      className="text-[11px] text-[var(--accent)] hover:underline"
                      onClick={() => setValue(fieldname, undefined)}
                    >
                      ↺ use company default ({company})
                    </button>
                  ) : null}
                  {!company && own ? (
                    <button
                      type="button"
                      className="text-[11px] text-[var(--accent)] hover:underline"
                      onClick={() => setValue(fieldname, undefined)}
                    >
                      Remove this default
                    </button>
                  ) : null}
                  {!company && !own && erpDefault ? (
                    <p className="text-[11px] text-[var(--text-tertiary)]">
                      Your ERP starts it at {erpDefault}
                    </p>
                  ) : null}
                </div>
              </li>
            );
          })}
        </ul>
      ) : (
        <p className="text-sm text-[var(--text-tertiary)]">
          No field starts with a value yet. Add one below, or leave it to your ERP.
        </p>
      )}

      <div className="border border-[var(--border)] rounded-[var(--radius-md)] p-3">
        <h4 className="mb-2 text-sm font-medium text-[var(--text-primary)]">
          Add a starting value
        </h4>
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
        <div className="flex flex-wrap gap-1.5">
          {candidates.slice(0, 40).map((f) => (
            <button
              key={f.fieldname}
              type="button"
              className="rounded-full border border-[var(--border)] px-2.5 py-1 text-xs text-[var(--text-secondary)] hover:border-[var(--accent)] hover:text-[var(--accent)]"
              onClick={() => {
                setAdded((prev) => (prev.includes(f.fieldname) ? prev : [...prev, f.fieldname]));
                setValue(f.fieldname, undefined);
              }}
            >
              + {fieldDisplayName(f)}
            </button>
          ))}
          {candidates.length === 0 ? (
            <p className="text-xs text-[var(--text-tertiary)]">
              {fields.length ? "Every editable field already has a row." : "No fields loaded yet."}
            </p>
          ) : null}
          {candidates.length > 40 ? (
            <p className="text-xs text-[var(--text-tertiary)]">
              {candidates.length - 40} more match - narrow the search to see them.
            </p>
          ) : null}
        </div>
      </div>

      {orphans.length ? (
        <Accordion
          title="Other saved values"
          open={showOtherSaved}
          onToggle={() => setShowOtherSaved((prev) => !prev)}
          meta={
            <span className="text-[10px] font-normal normal-case tracking-normal text-[var(--text-tertiary)]">
              {orphans.length} saved value{orphans.length === 1 ? "" : "s"} this screen cannot edit
            </span>
          }
        >
          <ul className="space-y-1 text-xs">
            {orphans.map((o) => (
              <li key={o.fieldname} className="flex justify-between gap-3">
                <span className="text-[var(--text-secondary)]">{o.fieldname}</span>
                <span className="min-w-0 truncate font-mono text-[var(--text-tertiary)]">
                  {display(o.value)} · {o.reason}
                </span>
              </li>
            ))}
          </ul>
          <p className="mt-2 text-[11px] text-[var(--text-tertiary)]">
            They stay exactly as saved and still apply to new records.
          </p>
        </Accordion>
      ) : null}
    </div>
  );
}

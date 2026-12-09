"use client";

import { Switch } from "@/components/ui/Switch";
import { LinkFieldSearch } from "@/components/erp/LinkFieldSearch";
import {
  defaultControlKind,
  defaultLinkTarget,
} from "@/lib/erpnext/default-value-controls";
import { parseStaticSelectOptions } from "@/lib/erpnext/select-options";
import type { DocField } from "@/types/erpnext-meta";

function asString(value: unknown): string {
  if (value === null || value === undefined) return "";
  return String(value);
}

type DefaultValueInputProps = {
  field: DocField;
  value: unknown;
  onChange: (next: unknown) => void;
  /** The entity being configured - authorises the link search as a parent. */
  doctypeName: string;
};

export function DefaultValueInput({
  field,
  value,
  onChange,
  doctypeName,
}: DefaultValueInputProps) {
  const kind = defaultControlKind(field);
  const inputClass = "fo-input w-full text-sm";

  switch (kind) {
    case "link": {
      const target = defaultLinkTarget(field);
      if (!target) return null;
      return (
        <LinkFieldSearch
          linkDoctype={target}
          parentDoctype={doctypeName}
          value={asString(value)}
          onChange={(next) => onChange(next || undefined)}
        />
      );
    }
    case "select": {
      const options = parseStaticSelectOptions(field) ?? [];
      return (
        <select
          className={inputClass}
          value={asString(value)}
          onChange={(e) => onChange(e.target.value || undefined)}
        >
          <option value="">No default</option>
          {options.map((option) => (
            <option key={option} value={option}>
              {option}
            </option>
          ))}
          {value && !options.includes(asString(value)) ? (
            <option value={asString(value)}>{asString(value)}</option>
          ) : null}
        </select>
      );
    }
    case "check": {
      const on = value === 1 || value === true || value === "1";
      // ERPNext stores a Check as 1/0; a string would fail server-side validation.
      return <Switch checked={on} onChange={(next) => onChange(next ? 1 : 0)} label="Starts ticked" />;
    }
    case "number": {
      return (
        <input
          type="number"
          className={inputClass}
          value={asString(value)}
          step={field.fieldtype === "Int" ? 1 : "any"}
          onChange={(e) => {
            const parsed = Number(e.target.value);
            onChange(e.target.value === "" || !Number.isFinite(parsed) ? undefined : parsed);
          }}
        />
      );
    }
    case "date":
      return (
        <input
          type="date"
          className={inputClass}
          value={asString(value).slice(0, 10)}
          onChange={(e) => onChange(e.target.value || undefined)}
        />
      );
    case "time":
      return (
        <input
          type="time"
          step={1}
          className={inputClass}
          value={asString(value)}
          onChange={(e) => onChange(e.target.value || undefined)}
        />
      );
    case "datetime":
      return (
        <input
          type="datetime-local"
          step={1}
          className={inputClass}
          value={asString(value).replace(" ", "T").slice(0, 19)}
          onChange={(e) => onChange(e.target.value ? e.target.value.replace("T", " ") : undefined)}
        />
      );
    case "textarea":
      return (
        <textarea
          className={`${inputClass} min-h-[60px]`}
          value={asString(value)}
          onChange={(e) => onChange(e.target.value || undefined)}
        />
      );
    default:
      return (
        <input
          type="text"
          className={inputClass}
          value={asString(value)}
          onChange={(e) => onChange(e.target.value || undefined)}
        />
      );
  }
}

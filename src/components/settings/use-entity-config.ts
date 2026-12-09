"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { extractSectionBreaks } from "@/lib/erpnext/field-layout";
import { normalizeDoctypeMeta, type DocField } from "@/types/erpnext-meta";

export type EntityDefaults = Record<string, unknown>;

/** Never offered as a table column or a hideable control — these are layout or containers. */
const NON_EDITABLE = new Set(["Section Break", "Column Break", "Tab Break", "Button", "Heading"]);

function parseStringArray(raw: unknown): string[] {
  if (!Array.isArray(raw)) return [];
  return raw.filter((x): x is string => typeof x === "string");
}

function parseDefaults(raw: unknown): EntityDefaults {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return {};
  return raw as EntityDefaults;
}

export function isTruthyFlag(value: unknown): boolean {
  return value === 1 || value === true || value === "1";
}

/** Move an item to a new index; returns the same array when the target is out of range. */
export function reorder<T>(list: T[], from: number, to: number): T[] {
  if (from === to || to < 0 || to >= list.length || from < 0 || from >= list.length) return list;
  const next = [...list];
  const [item] = next.splice(from, 1);
  if (item === undefined) return list;
  next.splice(to, 0, item);
  return next;
}

/**
 * Owns the state and persistence of one entity's `DocTypeConfig` row.
 *
 * Loading is deliberately non-blocking: `DocTypeConfigForm` renders its tabs
 * immediately and each panel shows its own pending state, so a slow ERP meta
 * call never hides the navigation the admin is trying to use.
 */
export function useEntityConfig(doctypeName: string, onSaved: () => void) {
  const [metaFields, setMetaFields] = useState<DocField[]>([]);
  const [metaLoaded, setMetaLoaded] = useState(false);
  const [listFields, setListFields] = useState<string[]>([]);
  const [hiddenFields, setHiddenFields] = useState<string[]>([]);
  const [sectionOrder, setSectionOrder] = useState<string[]>([]);
  const [defaultSectionOrder, setDefaultSectionOrder] = useState<string[]>([]);
  const [defaults, setDefaults] = useState<EntityDefaults>({});
  const [hasConfig, setHasConfig] = useState(false);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const fieldById = useMemo(() => new Map(metaFields.map((f) => [f.fieldname, f])), [metaFields]);

  /** Fields the admin may put on the list. */
  const columnFields = useMemo(
    () => metaFields.filter((f) => !NON_EDITABLE.has(f.fieldtype)),
    [metaFields]
  );

  /** Required fields must stay on the form: hiding one makes documents unsavable. */
  const requiredFieldNames = useMemo(
    () => new Set(metaFields.filter((f) => isTruthyFlag(f.reqd)).map((f) => f.fieldname)),
    [metaFields]
  );

  const sectionOrderChanged = useMemo(() => {
    if (sectionOrder.length !== defaultSectionOrder.length) return sectionOrder.length > 0;
    return sectionOrder.some((id, i) => id !== defaultSectionOrder[i]);
  }, [sectionOrder, defaultSectionOrder]);

  /**
   * Saved ids that no longer appear in the ERP meta. Reported, never dropped:
   * a meta call can fail transiently, and then "unknown" is not the same as "deleted".
   */
  const unmatched = useMemo(() => {
    if (!metaLoaded) return { listFields: [] as string[], hiddenFields: [] as string[] };
    return {
      listFields: listFields.filter((id) => !fieldById.has(id)),
      hiddenFields: hiddenFields.filter((id) => !fieldById.has(id)),
    };
  }, [fieldById, hiddenFields, listFields, metaLoaded]);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [metaRes, configRes] = await Promise.all([
        fetch(`/api/erpnext/doctype-meta?doctype=${encodeURIComponent(doctypeName)}`, {
          credentials: "same-origin",
        }),
        fetch(`/api/settings/doctypes/${encodeURIComponent(doctypeName)}`, {
          credentials: "same-origin",
        }),
      ]);

      let fields: DocField[] = [];
      if (metaRes.ok) {
        const meta = normalizeDoctypeMeta(await metaRes.json());
        fields = meta.fields;
        setMetaFields(fields);
        setMetaLoaded(true);
        setDefaultSectionOrder(extractSectionBreaks(fields).map((s) => s.id));
      } else {
        setError(
          "We couldn’t load this entity’s fields from your ERP. Check that the ERP is reachable and try again."
        );
      }

      if (configRes.ok) {
        const config = (await configRes.json()) as {
          id?: string;
          listFields?: unknown;
          hiddenFields?: unknown;
          sectionOrder?: unknown;
          defaultValues?: unknown;
        };
        setListFields(parseStringArray(config.listFields));
        setHiddenFields(parseStringArray(config.hiddenFields));
        const savedOrder = parseStringArray(config.sectionOrder);
        setSectionOrder(savedOrder.length ? savedOrder : extractSectionBreaks(fields).map((s) => s.id));
        setDefaults(parseDefaults(config.defaultValues));
        setHasConfig(Boolean(config.id));
      } else if (configRes.status === 403) {
        setError("You need organization admin access to change these settings.");
      } else {
        const body = (await configRes.json().catch(() => ({}))) as { error?: string };
        setError(body.error ?? "Could not load saved configuration");
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : "Failed to load");
    } finally {
      setLoading(false);
    }
  }, [doctypeName]);

  useEffect(() => {
    void load();
  }, [load]);

  /** Panels are useless without meta, so a failed read has to offer a way back. */
  const reload = useCallback(() => {
    void load();
  }, [load]);

  const toggleHidden = useCallback(
    (fieldname: string, hide: boolean) => {
      if (requiredFieldNames.has(fieldname)) return;
      setHiddenFields((prev) => {
        if (hide) return prev.includes(fieldname) ? prev : [...prev, fieldname];
        return prev.filter((f) => f !== fieldname);
      });
    },
    [requiredFieldNames]
  );

  const save = useCallback(async () => {
    setSaving(true);
    setError(null);
    const sanitizedHidden = hiddenFields.filter((id) => !requiredFieldNames.has(id));

    const res = await fetch(`/api/settings/doctypes/${encodeURIComponent(doctypeName)}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      credentials: "same-origin",
      body: JSON.stringify({
        listFields: listFields.length ? listFields : null,
        hiddenFields: sanitizedHidden.length ? sanitizedHidden : null,
        sectionOrder: sectionOrderChanged ? sectionOrder : null,
        defaultValues: Object.keys(defaults).length ? defaults : null,
      }),
    });
    setSaving(false);

    if (!res.ok) {
      const body = (await res.json().catch(() => ({}))) as { error?: string };
      setError(body.error ?? "Save failed");
      return false;
    }
    if (sanitizedHidden.length !== hiddenFields.length) setHiddenFields(sanitizedHidden);
    setHasConfig(true);
    onSaved();
    return true;
  }, [
    defaults,
    doctypeName,
    hiddenFields,
    listFields,
    onSaved,
    requiredFieldNames,
    sectionOrder,
    sectionOrderChanged,
  ]);

  const reset = useCallback(async () => {
    if (!hasConfig) return false;
    setSaving(true);
    const res = await fetch(`/api/settings/doctypes/${encodeURIComponent(doctypeName)}`, {
      method: "DELETE",
      credentials: "same-origin",
    });
    setSaving(false);
    if (!res.ok) return false;
    setListFields([]);
    setHiddenFields([]);
    setSectionOrder(defaultSectionOrder);
    setDefaults({});
    setHasConfig(false);
    onSaved();
    return true;
  }, [defaultSectionOrder, doctypeName, hasConfig, onSaved]);

  return {
    loading,
    saving,
    error,
    setError,
    metaFields,
    metaLoaded,
    columnFields,
    requiredFieldNames,
    hasConfig,
    listFields,
    setListFields,
    hiddenFields,
    toggleHidden,
    sectionOrder,
    setSectionOrder,
    sectionOrderChanged,
    defaults,
    setDefaults,
    unmatched,
    reload,
    save,
    reset,
  };
}

"use client";

import { useCallback, useEffect, useId, useRef, useState } from "react";
import Link from "next/link";
import { erpFetch } from "@/lib/erpnext/erp-fetch";
import {
  getClientLinkSearchCached,
  seedClientLinkOptionsFromNames,
  withClientLinkSearchInFlight,
} from "@/lib/erpnext/link-options-client-cache";
import { LINK_SETUP_HINTS } from "@/lib/settings/erp-setup-shared";
import { entityDisplayName } from "@/lib/ux/terms";

interface LinkFieldSearchProps {
  linkDoctype: string;
  /** Parent form DocType — used to authorize linked master searches */
  parentDoctype?: string;
  value: string;
  onChange: (v: string) => void;
  readOnly?: boolean;
  required?: boolean;
  hasError?: boolean;
  /** Optional field-equality filters, e.g. { root_type: "Liability", is_group: 0 } */
  filters?: Record<string, string | number | boolean>;
  /** Wizard focus target */
  dataErpField?: string;
  /** SSR-prefetched suggestions (used until live search returns) */
  initialSuggestions?: Suggestion[];
  /** Org-scoped cache key for User link fields */
  linkCacheScope?: string;
}

interface Suggestion {
  value: string;
  description?: string;
}

/**
 * Typeahead Link field — uses Frappe `search_link` via BFF (with list fallback).
 */
export function LinkFieldSearch({
  linkDoctype,
  parentDoctype,
  value,
  onChange,
  readOnly,
  required,
  hasError,
  filters,
  dataErpField,
  initialSuggestions,
  linkCacheScope = "",
}: LinkFieldSearchProps) {
  const [open, setOpen] = useState(false);
  const [q, setQ] = useState("");
  const [loading, setLoading] = useState(false);
  const [rows, setRows] = useState<Suggestion[]>(initialSuggestions ?? []);
  const [highlight, setHighlight] = useState(0);
  const [searchError, setSearchError] = useState<string | null>(null);
  const wrapRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const listboxId = useId();
  const filtersKey = filters ? JSON.stringify(filters) : "";

  const fetchSuggestions = useCallback(
    async (term: string) => {
      const cached = getClientLinkSearchCached(linkDoctype, parentDoctype, term, filtersKey, linkCacheScope);
      if (cached) {
        setRows(cached.results);
        setHighlight(0);
        setSearchError(null);
        return;
      }

      setLoading(true);
      setSearchError(null);
      try {
        const payload = await withClientLinkSearchInFlight(
          linkDoctype,
          parentDoctype,
          term,
          filtersKey,
          async () => {
            const params = new URLSearchParams({
              doctype: linkDoctype,
              q: term,
            });
            if (parentDoctype) params.set("parentDoctype", parentDoctype);
            if (filtersKey) params.set("filters", filtersKey);
            const res = await erpFetch(`/api/erpnext/link-search?${params}`);
            const json = await res.json();
            if (!res.ok) {
              throw new Error(typeof json?.error === "string" ? json.error : "Search failed");
            }
            const list = Array.isArray(json.results) ? json.results : [];
            return {
              results: list.map((r: { value?: string; description?: string }) => ({
                value: String(r.value ?? ""),
                description: r.description,
              })),
            };
          },
          linkCacheScope
        );
        setRows(payload.results);
        setHighlight(0);
      } catch {
        setSearchError("Search failed — try again.");
        setRows([]);
      } finally {
        setLoading(false);
      }
    },
    [linkDoctype, parentDoctype, filtersKey, linkCacheScope]
  );

  useEffect(() => {
    if (initialSuggestions?.length) {
      seedClientLinkOptionsFromNames(
        linkDoctype,
        initialSuggestions.map((s) => s.value),
        parentDoctype,
        linkCacheScope
      );
    }
  }, [linkDoctype, parentDoctype, initialSuggestions, linkCacheScope]);

  useEffect(() => {
    if (!open) return;
    const t = setTimeout(() => void fetchSuggestions(q), 200);
    return () => clearTimeout(t);
  }, [open, q, fetchSuggestions]);

  useEffect(() => {
    const onDoc = (e: MouseEvent) => {
      if (wrapRef.current && !wrapRef.current.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener("mousedown", onDoc);
    return () => document.removeEventListener("mousedown", onDoc);
  }, []);

  useEffect(() => {
    setHighlight((h) => (rows.length === 0 ? 0 : Math.min(h, rows.length - 1)));
  }, [rows.length]);

  const pick = useCallback(
    (v: string) => {
      onChange(v);
      setOpen(false);
      setQ("");
    },
    [onChange]
  );

  const onKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === "Escape") {
      e.preventDefault();
      setOpen(false);
      return;
    }
    if (!rows.length) return;
    if (e.key === "ArrowDown") {
      e.preventDefault();
      setHighlight((h) => Math.min(h + 1, rows.length - 1));
    }
    if (e.key === "ArrowUp") {
      e.preventDefault();
      setHighlight((h) => Math.max(h - 1, 0));
    }
    if (e.key === "Enter" && rows[highlight]) {
      e.preventDefault();
      pick(rows[highlight].value);
    }
  };

  if (readOnly) {
    return (
      <input
        type="text"
        readOnly
        value={value}
        data-erp-field={dataErpField}
        className="fo-input bg-[var(--surface-3)] cursor-not-allowed text-[var(--text-secondary)]"
      />
    );
  }

  return (
    <div ref={wrapRef} className="relative">
      <input
        ref={inputRef}
        type="text"
        autoComplete="off"
        data-erp-field={dataErpField}
        value={open ? q : value}
        onChange={(e) => {
          const next = e.target.value;
          setQ(next);
          onChange(next);
          if (!open) setOpen(true);
        }}
        onBlur={() => {
          window.setTimeout(() => {
            setOpen(false);
            setQ("");
          }, 120);
        }}
        onFocus={() => {
          setOpen(true);
          setQ(value);
          const cached = getClientLinkSearchCached(linkDoctype, parentDoctype, value, filtersKey, linkCacheScope);
          if (cached?.results.length) {
            setRows(cached.results);
            return;
          }
          if (initialSuggestions?.length) {
            setRows(initialSuggestions);
          }
          void fetchSuggestions(value);
        }}
        onKeyDown={onKeyDown}
        placeholder={
          required
            ? linkDoctype
              ? `Search ${entityDisplayName(linkDoctype)}…`
              : "Search…"
            : "Optional"
        }
        className={`fo-input ${hasError ? "border border-red-500 bg-[var(--surface)]" : ""}`}
        aria-required={required}
        aria-expanded={open}
        aria-controls={listboxId}
        role="combobox"
      />
      {open && (
        <div
          id={listboxId}
          role="listbox"
          className="absolute z-50 mt-1 max-h-56 w-full overflow-auto rounded-[var(--radius)] border border-[var(--border)] bg-[var(--surface)] shadow-[var(--shadow-md)]"
        >
          {searchError ? (
            <div className="px-3 py-2 text-xs text-[var(--danger)]">{searchError}</div>
          ) : loading ? (
            <div className="px-3 py-2 text-xs text-[var(--text-tertiary)]">Loading…</div>
          ) : rows.length === 0 ? (
            <div className="px-3 py-2 text-xs space-y-1">
              {q.trim() ? (
                <p className="text-[var(--text-tertiary)]">No matches for &ldquo;{q}&rdquo;</p>
              ) : LINK_SETUP_HINTS[linkDoctype] ? (
                <>
                  <p className="text-[var(--text-tertiary)]">
                    No {LINK_SETUP_HINTS[linkDoctype].label} in ERPNext yet.
                  </p>
                  <Link
                    href="/dashboard/settings/general"
                    className="inline-block text-[var(--accent)] hover:underline"
                    onClick={() => setOpen(false)}
                  >
                    Set up in Settings → ERP setup
                  </Link>
                </>
              ) : (
                <p className="text-[var(--text-tertiary)]">No matches</p>
              )}
            </div>
          ) : (
            rows.map((r, idx) => (
              <button
                key={r.value}
                type="button"
                role="option"
                aria-selected={idx === highlight}
                className={`block w-full px-3 py-2 text-left text-sm hover:bg-[var(--surface-2)] ${
                  idx === highlight ? "bg-[var(--surface-2)]" : ""
                }`}
                onMouseDown={(e) => e.preventDefault()}
                onMouseEnter={() => setHighlight(idx)}
                onClick={() => pick(r.value)}
              >
                <span className="font-medium text-[var(--text-primary)]">{r.value}</span>
                {r.description ? (
                  <span className="ml-2 text-xs text-[var(--text-tertiary)]">{r.description}</span>
                ) : null}
              </button>
            ))
          )}
        </div>
      )}
    </div>
  );
}

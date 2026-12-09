"use client";

import Link from "next/link";
import { useRef } from "react";
import { useVirtualizer } from "@tanstack/react-virtual";

export interface Column<T> {
  key: string;
  label: string;
  sortable?: boolean;
  render?: (row: T) => React.ReactNode;
}

export interface TableSortState {
  column: string;
  direction: "asc" | "desc";
}

interface DataTableProps<T> {
  data: T[];
  columns: Column<T>[];
  getRowId?: (row: T) => string | number;
  emptyMessage?: string;
  loading?: boolean;
  loadingSkeletonRows?: number;
  sortState?: TableSortState | null;
  onSortColumn?: (column: string) => void;
  actionsColumn?: {
    label?: string;
    render: (row: T) => React.ReactNode;
  };
  selection?: {
    selectedIds: Set<string>;
    onToggle: (id: string) => void;
    onToggleAll: (select: boolean, ids: string[]) => void;
    idFromRow: (row: T) => string;
  };
}

function SortGlyph({ active, direction }: { active: boolean; direction: "asc" | "desc" }) {
  return (
    <span
      className={`ml-1 inline-flex flex-col leading-none ${
        active ? "text-[var(--text-primary)]" : "text-[var(--text-tertiary)]"
      }`}
      aria-hidden
    >
      <span className={active && direction === "asc" ? "opacity-100" : "opacity-40"}>▲</span>
      <span className={`-mt-1 ${active && direction === "desc" ? "opacity-100" : "opacity-40"}`}>▼</span>
    </span>
  );
}

const VIRTUALIZE_THRESHOLD = 50;
const ROW_HEIGHT = 44;

export function DataTable<T extends object>({
  data,
  columns,
  getRowId,
  emptyMessage = "No data",
  loading,
  loadingSkeletonRows = 5,
  sortState,
  onSortColumn,
  actionsColumn,
  selection,
}: DataTableProps<T>) {
  const parentRef = useRef<HTMLDivElement>(null);
  const virtualize = data.length > VIRTUALIZE_THRESHOLD;

  const virtualizer = useVirtualizer({
    count: virtualize ? data.length : 0,
    getScrollElement: () => parentRef.current,
    estimateSize: () => ROW_HEIGHT,
    overscan: 8,
  });

  if (loading) {
    const placeholders = Array.from({ length: loadingSkeletonRows }, (_, i) => i);
    return (
      <div className="overflow-x-auto rounded-[var(--radius)] border border-[var(--border)] bg-[var(--surface)] shadow-[var(--shadow)]">
        <table className="min-w-full divide-y divide-[var(--border)]">
          <thead>
            <tr>
              {selection ? <th className="w-10 px-3 py-3 bg-[var(--surface-2)]" /> : null}
              {columns.map((col) => (
                <th
                  key={col.key}
                  className="px-4 py-3 text-left text-[11px] font-semibold uppercase tracking-[0.5px] text-[var(--text-tertiary)] bg-[var(--surface-2)]"
                >
                  {col.label}
                </th>
              ))}
              {actionsColumn ? (
                <th className="px-4 py-3 text-right text-[11px] font-semibold uppercase tracking-[0.5px] text-[var(--text-tertiary)] bg-[var(--surface-2)] w-24">
                  {actionsColumn.label ?? "Actions"}
                </th>
              ) : null}
            </tr>
          </thead>
          <tbody className="divide-y divide-[var(--border)]">
            {placeholders.map((i) => (
              <tr key={i}>
                {selection ? (
                  <td className="px-3 py-3">
                    <div className="h-4 w-4 animate-pulse rounded bg-[var(--surface-3)]" />
                  </td>
                ) : null}
                {columns.map((col) => (
                  <td key={col.key} className="px-4 py-3">
                    <div className="h-4 w-full max-w-[10rem] animate-pulse rounded bg-[var(--surface-3)]" />
                  </td>
                ))}
                {actionsColumn ? (
                  <td className="px-4 py-3">
                    <div className="ml-auto h-4 w-12 animate-pulse rounded bg-[var(--surface-3)]" />
                  </td>
                ) : null}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    );
  }

  if (data.length === 0) {
    return (
      <div className="rounded-[var(--radius)] border border-[var(--border)] bg-[var(--surface)] shadow-[var(--shadow)] p-10 text-center">
        <div className="mx-auto mb-4 flex h-16 w-16 items-center justify-center rounded-full bg-[var(--surface-2)] text-3xl">
          📄
        </div>
        <p className="text-[var(--text-secondary)]">{emptyMessage}</p>
      </div>
    );
  }

  const rowIds = selection ? data.map((r) => selection.idFromRow(r)) : [];
  const allSelected =
    selection && rowIds.length > 0 && rowIds.every((id) => selection.selectedIds.has(id));

  const renderRow = (row: T, idx: number) => {
    const id = getRowId ? String(getRowId(row)) : String((row as Record<string, unknown>).name ?? idx);
    const selId = selection ? selection.idFromRow(row) : "";
    return (
      <tr key={id} className="hover:bg-[var(--surface-2)]" style={virtualize ? { height: ROW_HEIGHT } : undefined}>
        {selection ? (
          <td className="px-3 py-3">
            <input
              type="checkbox"
              className="rounded border-[var(--border-strong)]"
              checked={selection.selectedIds.has(selId)}
              onChange={() => selection.onToggle(selId)}
              aria-label={`Select row ${selId}`}
            />
          </td>
        ) : null}
        {columns.map((col) => (
          <td
            key={col.key}
            className="px-4 py-3 text-[13px] text-[var(--text-primary)] whitespace-nowrap"
          >
            {col.render ? col.render(row) : String((row as Record<string, unknown>)[col.key] ?? "")}
          </td>
        ))}
        {actionsColumn ? (
          <td className="px-4 py-3 text-right text-sm whitespace-nowrap">{actionsColumn.render(row)}</td>
        ) : null}
      </tr>
    );
  };

  const tableHeader = (
    <thead>
      <tr>
        {selection ? (
          <th className="w-10 px-3 py-3 bg-[var(--surface-2)]">
            <input
              type="checkbox"
              className="rounded border-[var(--border-strong)]"
              checked={allSelected}
              onChange={(e) => selection!.onToggleAll(e.target.checked, rowIds)}
              aria-label="Select all rows"
            />
          </th>
        ) : null}
        {columns.map((col) => (
          <th
            key={col.key}
            className="px-4 py-3 text-left text-[11px] font-semibold uppercase tracking-[0.5px] text-[var(--text-tertiary)] bg-[var(--surface-2)]"
          >
            {col.sortable && onSortColumn ? (
              <button
                type="button"
                onClick={() => onSortColumn(col.key)}
                className="inline-flex items-center font-semibold hover:text-[var(--text-primary)]"
              >
                {col.label}
                <SortGlyph
                  active={sortState?.column === col.key}
                  direction={sortState?.column === col.key ? sortState.direction : "asc"}
                />
              </button>
            ) : (
              col.label
            )}
          </th>
        ))}
        {actionsColumn ? (
          <th className="px-4 py-3 text-right text-[11px] font-semibold uppercase tracking-[0.5px] text-[var(--text-tertiary)] bg-[var(--surface-2)] w-28">
            {actionsColumn.label ?? "Actions"}
          </th>
        ) : null}
      </tr>
    </thead>
  );

  if (!virtualize) {
    return (
      <div className="overflow-x-auto rounded-[var(--radius)] border border-[var(--border)] bg-[var(--surface)] shadow-[var(--shadow)]">
        <table className="min-w-full divide-y divide-[var(--border)]">
          {tableHeader}
          <tbody className="divide-y divide-[var(--border)]">
            {data.map((row, idx) => renderRow(row, idx))}
          </tbody>
        </table>
      </div>
    );
  }

  const virtualRows = virtualizer.getVirtualItems();
  const colSpan =
    columns.length + (selection ? 1 : 0) + (actionsColumn ? 1 : 0);
  const paddingTop = virtualRows.length > 0 ? virtualRows[0].start : 0;
  const paddingBottom =
    virtualRows.length > 0
      ? virtualizer.getTotalSize() - virtualRows[virtualRows.length - 1].end
      : 0;

  return (
    <div
      ref={parentRef}
      className="max-h-[600px] overflow-auto rounded-[var(--radius)] border border-[var(--border)] bg-[var(--surface)] shadow-[var(--shadow)]"
    >
      <table className="min-w-full divide-y divide-[var(--border)]">
        {tableHeader}
        <tbody className="divide-y divide-[var(--border)]">
          {paddingTop > 0 ? (
            <tr aria-hidden>
              <td colSpan={colSpan} style={{ height: paddingTop, padding: 0, border: 0 }} />
            </tr>
          ) : null}
          {virtualRows.map((vRow) => renderRow(data[vRow.index], vRow.index))}
          {paddingBottom > 0 ? (
            <tr aria-hidden>
              <td colSpan={colSpan} style={{ height: paddingBottom, padding: 0, border: 0 }} />
            </tr>
          ) : null}
        </tbody>
      </table>
    </div>
  );
}

export function TableLink({ href, children }: { href: string; children: React.ReactNode }) {
  return (
    <Link href={href} className="font-medium text-[var(--accent)] hover:text-[var(--accent-hover)]">
      {children}
    </Link>
  );
}

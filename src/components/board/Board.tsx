"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { PageHeader } from "@/components/ui/PageHeader";
import { SectionCard } from "@/components/ui/SectionCard";

type Card = {
  name: string;
  title: string;
  subtitle?: string;
  href: string | null;
  doctype: string;
  stageKey: string | null;
  stageLabel: string;
  department: string | null;
  owner: string | null;
  modified: string | null;
  actionNames?: string[];
};

type Row = { id: "tasks" | "upcoming" | "completed"; label: string; cards: Card[] };

const UNASSIGNED = "Unassigned";

function CardTile({ card, actions }: { card: Card; actions?: boolean }) {
  const body = (
    <div className="fo-card h-full p-3">
      <p className="truncate text-sm font-medium text-[var(--text-primary)]" title={card.title}>
        {card.title}
      </p>
      <p className="mt-0.5 truncate text-xs text-[var(--text-tertiary)]" title={card.subtitle ?? card.name}>
        {card.subtitle ?? card.name}
      </p>
      <div className="mt-2 flex flex-wrap items-center gap-1">
        <span className="inline-flex rounded-full bg-[var(--surface-2)] px-2 py-0.5 text-[11px] text-[var(--text-secondary)]">
          {card.stageLabel}
        </span>
        <span className="text-[11px] text-[var(--text-tertiary)]">{card.doctype}</span>
      </div>
      {actions && card.actionNames?.length ? (
        <p className="mt-2 text-[11px] text-[var(--accent)]">Opens: {card.actionNames.join(", ")}</p>
      ) : null}
      {card.owner ? (
        <p className="mt-1 truncate text-[11px] text-[var(--text-tertiary)]" title={card.owner}>
          {card.owner}
        </p>
      ) : null}
    </div>
  );

  return card.href ? (
    <Link href={card.href} className="block w-60 shrink-0">
      {body}
    </Link>
  ) : (
    <div className="w-60 shrink-0">{body}</div>
  );
}

function Strip({ cards }: { cards: Card[] }) {
  return (
    <div className="flex gap-3 overflow-x-auto pb-1">
      {cards.map((card) => (
        <CardTile key={`${card.doctype}/${card.name}`} card={card} />
      ))}
    </div>
  );
}

/** Upcoming is the department pool, so it groups by the owner's department. */
function Pool({ cards }: { cards: Card[] }) {
  const pools = new Map<string, Card[]>();
  for (const card of cards) {
    const key = card.department ?? UNASSIGNED;
    pools.set(key, [...(pools.get(key) ?? []), card]);
  }
  const ordered = [...pools.entries()].sort((a, b) =>
    a[0] === UNASSIGNED ? 1 : b[0] === UNASSIGNED ? -1 : a[0].localeCompare(b[0])
  );
  return (
    <div className="space-y-4">
      {ordered.map(([department, group]) => (
        <div key={department}>
          <p className="mb-2 text-xs font-medium uppercase tracking-wide text-[var(--text-tertiary)]">
            {department}
          </p>
          <Strip cards={group} />
        </div>
      ))}
    </div>
  );
}

export function Board() {
  const [rows, setRows] = useState<Row[]>([]);
  const [reserveNote, setReserveNote] = useState<string | null>(null);
  const [status, setStatus] = useState<"loading" | "ready" | "error">("loading");
  const [message, setMessage] = useState<string | null>(null);

  const load = useCallback(async () => {
    setStatus("loading");
    try {
      const res = await fetch("/api/board", { credentials: "same-origin" });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setMessage(data.error ?? "Could not load the board");
        setStatus("error");
        return;
      }
      setRows(data.rows ?? []);
      setReserveNote(data.reserves?.error ?? null);
      setStatus("ready");
    } catch (err) {
      setMessage(err instanceof Error ? err.message : "Network error");
      setStatus("error");
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const rowOf = (id: Row["id"]) => rows.find((r) => r.id === id)?.cards ?? [];
  const tasks = rowOf("tasks");
  const upcoming = rowOf("upcoming");
  const completed = rowOf("completed");
  const empty = status === "ready" && tasks.length + upcoming.length + completed.length === 0;

  return (
    <div className="space-y-6">
      <PageHeader
        title="Board"
        description="Records grouped by where your workflows have them. Three rows: what is yours to move, what is waiting elsewhere, what has landed."
        actions={
          <button
            type="button"
            className="fo-btn fo-btn-secondary text-sm"
            onClick={() => void load()}
            disabled={status === "loading"}
          >
            {status === "loading" ? "Reloading…" : "Reload"}
          </button>
        }
      />

      {status === "error" ? (
        <p className="text-sm text-[var(--danger)]">{message}</p>
      ) : reserveNote ? (
        <p className="-mt-3 mb-4 text-sm text-[var(--warning)]">
          {reserveNote} Native workflows below are unaffected.
        </p>
      ) : empty ? (
        <SectionCard>
          <p className="text-sm text-[var(--text-tertiary)]">
            Nothing to show yet. A row fills up once an entity has a published workflow and records sitting in it.{" "}
            <Link href="/dashboard/settings/workflows" className="text-[var(--accent)] hover:underline">
              Author a workflow
            </Link>
          </p>
        </SectionCard>
      ) : (
        <>
          <SectionCard title="Tasks" description={`${tasks.length} ready for you`}>
            {tasks.length === 0 ? (
              <p className="text-sm text-[var(--text-tertiary)]">Nothing is waiting on you.</p>
            ) : (
              <div className="flex gap-3 overflow-x-auto pb-1">
                {tasks.map((card) => (
                  <CardTile key={`${card.doctype}/${card.name}`} card={card} actions />
                ))}
              </div>
            )}
          </SectionCard>

          <SectionCard title="Upcoming" description="Pooled by department">
            {upcoming.length === 0 ? (
              <p className="text-sm text-[var(--text-tertiary)]">No records are parked here.</p>
            ) : (
              <Pool cards={upcoming} />
            )}
          </SectionCard>

          <SectionCard title="Completed" description={`${completed.length} finished`}>
            {completed.length === 0 ? (
              <p className="text-sm text-[var(--text-tertiary)]">Nothing has reached a final stage.</p>
            ) : (
              <Strip cards={completed} />
            )}
          </SectionCard>
        </>
      )}
    </div>
  );
}

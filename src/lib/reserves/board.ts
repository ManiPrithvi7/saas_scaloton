/**
 * Reserve Release state placement for the board. The extension owns the transitions;
 * this file only decides which row a card belongs in, so no allocation rule lives
 * here.
 *
 * The names are the ones in docs/FRAPPE-RESERVE-GOVERNANCE-HANDOFF.md §4. An unlisted
 * state is never dropped — it reads as its own label in Upcoming, because hiding live
 * stock work is worse than a rough label.
 */

import type { BoardCard } from "@/lib/board/bucket";
import type { ReserveInboxItem } from "@/lib/reserves/client";

/** The reserve path ends here: no hold is left for a HOD to act on. */
export const TERMINAL_RESERVE_STATES = new Set([
  "Expired",
  "External Purchase",
  "Received",
  "Closed",
]);

/** A countdown is only honest while stock is actually held against a deadline. */
export const COUNTDOWN_STATES = new Set(["Pending HOD Approval", "Approved / Committed"]);

/** Waiting siblings have no timer and must not look like they have reserved stock. */
export const WAITING_STATES = new Set(["Needs Supply", "Waiting for Sibling Supply"]);

export const RESERVE_HREF_BASE = "/dashboard/reserves";

export function reserveHref(name: string): string {
  return `${RESERVE_HREF_BASE}/${encodeURIComponent(name)}`;
}

export function stageLabelOf(state: string | null): string {
  if (!state) return "Unrouted";
  if (state === "Pending HOD Approval") return "Awaiting HOD";
  if (state === "Approved / Committed") return "Committed";
  if (state === "Needs Supply") return "Needs supply";
  if (state === "Waiting for Sibling Supply") return "Waiting on sibling";
  return state;
}

export function isCountdownState(state: string | null): boolean {
  return Boolean(state && COUNTDOWN_STATES.has(state));
}

export function isWaitingState(state: string | null): boolean {
  return Boolean(state && WAITING_STATES.has(state));
}

export function toReserveCards(
  items: ReserveInboxItem[],
  departmentOf: (owner: string | null) => string | null
): BoardCard[] {
  return items
    .filter((item) => item.name)
    .map((item) => ({
      name: item.name,
      title: [item.itemCode ?? item.name, item.requiredKg ? `${item.requiredKg} kg` : null]
        .filter(Boolean)
        .join(" · "),
      subtitle: item.salesOrder ?? item.customer ?? undefined,
      href: reserveHref(item.name),
      state: item.state,
      owner: item.owner,
      modified: item.modified,
      doctype: "Reserve Release",
      stageKey: item.state?.toLowerCase().replace(/[^a-z0-9]+/g, "-") ?? null,
      stageLabel: stageLabelOf(item.state),
      department: departmentOf(item.owner),
      actionNames: item.actions.map(actionLabel),
    }));
}

/** Terminal first, then anything with a server-authorized action, then the rest. */
export function splitReserveCards(cards: BoardCard[]) {
  const tasks: BoardCard[] = [];
  const upcoming: BoardCard[] = [];
  const completed: BoardCard[] = [];
  for (const card of cards) {
    if (card.state && TERMINAL_RESERVE_STATES.has(card.state)) completed.push(card);
    else if (card.actionNames?.length) tasks.push(card);
    else upcoming.push(card);
  }
  return { tasks, upcoming, completed };
}

const ACTION_LABELS: Record<string, string> = {
  approve: "Approve",
  retry_cohort: "Retry cohort",
  reassign_and_approve: "Reassign",
  override_external: "Route external",
  dispatch: "Record dispatch",
  receive: "Record receipt",
};

export function actionLabel(action: string): string {
  return ACTION_LABELS[action] ?? action;
}

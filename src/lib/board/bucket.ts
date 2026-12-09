import { workflowStateName } from "@/lib/workflow/erp-publish";

export type BoardStage = {
  key: string;
  label: string;
  order: number;
  erpStateName?: string | null;
};

export type BoardMove = {
  name: string;
  fromStageKey: string;
  toStageKey: string;
  allowedRole?: string | null;
};

export type RawCard = {
  name: string;
  /** Whatever the entity shows in its own list view, falling back to the name. */
  title: string;
  subtitle?: string;
  /** Null when the entity has no dashboard route the board can find. */
  href: string | null;
  state: string | null;
  owner: string | null;
  modified: string | null;
};

export type BoardCard = RawCard & {
  doctype: string;
  stageKey: string | null;
  stageLabel: string;
  department: string | null;
  /** Only the tasks row needs to name the buttons that open from here. */
  actionNames?: string[];
};

export type BoardRows = {
  tasks: BoardCard[];
  upcoming: BoardCard[];
  completed: BoardCard[];
};

/** The Workflow State name a stage was published under, or would be published under. */
export function stateNameOf(orgSlug: string, workflowSlug: string, stage: BoardStage): string {
  return stage.erpStateName ?? workflowStateName(orgSlug, workflowSlug, stage.key);
}

/** Nothing leaves a terminal stage, so reaching it means the record is finished. */
export function isTerminalStage(moves: BoardMove[], stageKey: string): boolean {
  return !moves.some((m) => m.fromStageKey === stageKey);
}

function stageForState(
  stages: BoardStage[],
  state: string | null,
  orgSlug: string,
  workflowSlug: string
): BoardStage | null {
  if (!state) return null;
  return stages.find((s) => stateNameOf(orgSlug, workflowSlug, s) === state) ?? null;
}

/**
 * Split one doctype's records into the three rows.
 *
 * A record is in Tasks when some move out of its stage is open to one of my roles,
 * in Completed when its stage has no way out, and Upcoming otherwise — which also
 * catches records created before the flow was published (no workflow_state) and
 * states the graph no longer knows about. Dropping live work from a board is worse
 * than filing it under the least-bad heading.
 */
export function bucketCards(params: {
  cards: RawCard[];
  doctype: string;
  stages: BoardStage[];
  moves: BoardMove[];
  orgSlug: string;
  workflowSlug: string;
  roles: string[];
  departmentOf: (owner: string | null) => string | null;
}): BoardRows {
  const { cards, doctype, stages, moves, orgSlug, workflowSlug, roles, departmentOf } = params;
  const rows: BoardRows = { tasks: [], upcoming: [], completed: [] };

  for (const card of cards) {
    const stage = stageForState(stages, card.state, orgSlug, workflowSlug);
    const open = stage
      ? moves.filter(
          (m) => m.fromStageKey === stage.key && (!m.allowedRole || roles.includes(m.allowedRole))
        )
      : [];
    const shaped: BoardCard = {
      ...card,
      doctype,
      stageKey: stage?.key ?? null,
      stageLabel: stage?.label ?? "Not started",
      department: departmentOf(card.owner),
    };

    if (stage && isTerminalStage(moves, stage.key)) {
      rows.completed.push(shaped);
    } else if (open.length > 0) {
      rows.tasks.push({ ...shaped, actionNames: open.map((m) => m.name) });
    } else {
      rows.upcoming.push(shaped);
    }
  }

  return rows;
}

/** Newest first: the completed row reads as "what just landed", not an archive. */
export function byModifiedDesc(a: RawCard, b: RawCard): number {
  return (b.modified ?? "").localeCompare(a.modified ?? "");
}

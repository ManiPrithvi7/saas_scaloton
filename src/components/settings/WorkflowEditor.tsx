"use client";

import { useCallback, useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { SectionCard } from "@/components/ui/SectionCard";

export type StageDraft = {
  key: string;
  label: string;
  docStatus: number;
  allowEdit: string;
  gate: string;
  hiddenFields: string[];
};

export type ActionDraft = {
  name: string;
  fromStageKey: string;
  toStageKey: string;
  allowedRole: string;
  condition: string;
  capabilityKey: string;
  gate: string;
};

const DOC_STATUS = [
  { value: 0, label: "Draft" },
  { value: 1, label: "Submitted" },
  { value: 2, label: "Cancelled" },
];

const GATES = [
  { value: "soft", label: "Try, and move on" },
  { value: "hard", label: "Block until it works" },
];

function keyFromLabel(label: string, taken: string[]): string {
  const base =
    label
      .trim()
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "_")
      .replace(/^_+|_+$/g, "") || "stage";
  if (!taken.includes(base)) return base;
  let n = 2;
  while (taken.includes(`${base}_${n}`)) n += 1;
  return `${base}_${n}`;
}

const cell = "px-2 py-2 align-top";
const input = "fo-input w-full min-w-[110px] text-sm";
const head = "px-2 py-2 text-left font-medium";

type EditorProps = {
  slug: string;
  name: string;
  description: string | null;
  driverDoctype: string;
  isActive: boolean;
  publishedAt: string | null;
  /** Fieldnames of the driver entity, for the per-stage visibility picker. */
  fieldNames: string[];
  capabilities: { key: string; label: string }[];
  roles: string[];
};

export function WorkflowEditor(props: EditorProps) {
  const router = useRouter();
  const [name, setName] = useState(props.name);
  const [description, setDescription] = useState(props.description ?? "");
  const [isActive, setIsActive] = useState(props.isActive);
  const [stages, setStages] = useState<StageDraft[]>([]);
  const [actions, setActions] = useState<ActionDraft[]>([]);
  const [ready, setReady] = useState(false);
  const [busy, setBusy] = useState<"save" | "publish" | "delete" | null>(null);
  const [message, setMessage] = useState<string | null>(null);

  const load = useCallback(async () => {
    const res = await fetch(`/api/workflows/${encodeURIComponent(props.slug)}`, { credentials: "same-origin" });
    const data = await res.json().catch(() => ({}));
    if (res.ok) {
      const workflow = data.workflow ?? {};
      setStages(
        (workflow.stages ?? []).map((s: StageDraft & { fieldConfig: { hiddenFields?: string[] } | null }) => ({
          key: s.key,
          label: s.label,
          docStatus: s.docStatus,
          allowEdit: s.allowEdit ?? "",
          gate: s.gate,
          hiddenFields: s.fieldConfig?.hiddenFields ?? [],
        }))
      );
      setActions(
        (workflow.actions ?? []).map((a: ActionDraft) => ({
          name: a.name,
          fromStageKey: a.fromStageKey,
          toStageKey: a.toStageKey,
          allowedRole: a.allowedRole ?? "",
          condition: a.condition ?? "",
          capabilityKey: a.capabilityKey ?? "",
          gate: a.gate,
        }))
      );
    }
    setReady(true);
  }, [props.slug]);

  useEffect(() => {
    void load();
  }, [load]);

  const stageKeys = stages.map((s) => s.key);

  /** A move can outlive the stage it pointed at (rename, then delete) — show it, don't hide it. */
  const staleStageOption = (value: string) =>
    !value || stageKeys.includes(value) ? null : <option value={value}>{value} (no such stage)</option>;

  const patchStage = (index: number, patch: Partial<StageDraft>) =>
    setStages(
      stages.map((s, i) => {
        if (i !== index) return s;
        const merged = { ...s, ...patch };
        // Keys feed the move dropdowns, so a rename follows them along; typing a
        // key yourself wins until the next label edit.
        if (patch.label !== undefined && patch.key === undefined) {
          merged.key = keyFromLabel(
            patch.label,
            stages.filter((_, j) => j !== index).map((o) => o.key)
          );
        }
        return merged;
      })
    );

  const addStage = () => {
    const key = keyFromLabel(`stage ${stages.length + 1}`, stageKeys);
    setStages([...stages, { key, label: key.replace(/_/g, " "), docStatus: 0, allowEdit: "", gate: "soft", hiddenFields: [] }]);
  };

  const removeStage = (index: number) => {
    const gone = stages[index].key;
    setStages(stages.filter((_, i) => i !== index));
    setActions(actions.filter((a) => a.fromStageKey !== gone && a.toStageKey !== gone));
  };

  const patchAction = (index: number, patch: Partial<ActionDraft>) =>
    setActions(actions.map((a, i) => (i === index ? { ...a, ...patch } : a)));

  const addAction = () => {
    setActions([
      ...actions,
      {
        name: "",
        fromStageKey: stageKeys[0] ?? "",
        toStageKey: stageKeys[1] ?? stageKeys[0] ?? "",
        allowedRole: "",
        condition: "",
        capabilityKey: "",
        gate: "hard",
      },
    ]);
  };

  const payload = () => ({
    name,
    description,
    isActive,
    driverDoctype: props.driverDoctype,
    stages: stages.map((s, i) => ({
      key: s.key,
      label: s.label,
      order: i,
      docStatus: s.docStatus,
      allowEdit: s.allowEdit || null,
      gate: s.gate,
      fieldConfig: s.hiddenFields.length ? { hiddenFields: s.hiddenFields } : null,
    })),
    actions: actions.map((a) => ({
      name: a.name,
      fromStageKey: a.fromStageKey,
      toStageKey: a.toStageKey,
      allowedRole: a.allowedRole || null,
      condition: a.condition || null,
      capabilityKey: a.capabilityKey || null,
      gate: a.gate,
    })),
  });

  const postGraph = async (): Promise<string | null> => {
    const res = await fetch(`/api/workflows/${encodeURIComponent(props.slug)}`, {
      method: "PATCH",
      credentials: "same-origin",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload()),
    });
    const data = await res.json().catch(() => ({}));
    return res.ok ? null : (data.error ?? "Could not save");
  };

  const save = async () => {
    setBusy("save");
    setMessage(null);
    const error = await postGraph();
    setBusy(null);
    if (error) {
      setMessage(error);
      return;
    }
    router.refresh();
  };

  const publish = async () => {
    setBusy("publish");
    setMessage(null);
    // Publish reads the graph from Postgres, so save it first.
    const saveError = await postGraph();
    if (saveError) {
      setBusy(null);
      setMessage(saveError);
      return;
    }
    const res = await fetch(`/api/workflows/${encodeURIComponent(props.slug)}/publish`, {
      method: "POST",
      credentials: "same-origin",
    });
    const data = await res.json().catch(() => ({}));
    setBusy(null);
    if (!res.ok) {
      setMessage(data.error ?? "Publish failed");
      return;
    }
    setMessage(
      data.orphans?.length
        ? `Live as ${data.workflowName}. ERP kept ${data.orphans.join(", ")} because records still sit in them.`
        : `Live as ${data.workflowName}.`
    );
    router.refresh();
  };

  const remove = async () => {
    setBusy("delete");
    setMessage(null);
    const res = await fetch(`/api/workflows/${encodeURIComponent(props.slug)}`, {
      method: "DELETE",
      credentials: "same-origin",
    });
    const data = await res.json().catch(() => ({}));
    setBusy(null);
    if (!res.ok) {
      setMessage(data.error ?? "Could not delete");
      return;
    }
    router.push("/dashboard/settings/workflows");
  };

  return (
    <div className="space-y-6">
      <SectionCard title="Workflow">
        <div className="grid gap-4 sm:grid-cols-2">
          <div>
            <label htmlFor="wf-name" className="mb-1 block text-sm font-medium">
              Name
            </label>
            <input id="wf-name" className={input} value={name} onChange={(e) => setName(e.target.value)} />
          </div>
          <div>
            <label htmlFor="wf-driver" className="mb-1 block text-sm font-medium">
              Moves records of
            </label>
            <input id="wf-driver" className={`${input} font-mono text-xs`} value={props.driverDoctype} readOnly />
          </div>
          <div className="sm:col-span-2">
            <label htmlFor="wf-description" className="mb-1 block text-sm font-medium">
              Note for your team
            </label>
            <input
              id="wf-description"
              className="fo-input w-full"
              value={description}
              onChange={(e) => setDescription(e.target.value)}
            />
          </div>
          <label className="flex items-center gap-2 text-sm">
            <input type="checkbox" checked={isActive} onChange={(e) => setIsActive(e.target.checked)} />
            Turn this flow on
          </label>
        </div>
      </SectionCard>

      <SectionCard
        title="Stages"
        description="A record sits in one stage at a time. The first stage is where new records land."
        actions={
          <button type="button" className="fo-btn fo-btn-secondary text-xs" onClick={addStage} disabled={!ready}>
            + Add stage
          </button>
        }
      >
        {!ready ? (
          <p className="text-sm text-[var(--text-tertiary)]">Loading…</p>
        ) : stages.length === 0 ? (
          <p className="text-sm text-[var(--text-tertiary)]">No stages yet. Add at least one.</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead className="text-[var(--text-secondary)]">
                <tr>
                  <th className={head}>Stage</th>
                  <th className={`${head} w-32`}>Key</th>
                  <th className={`${head} w-32`}>ERP status</th>
                  <th className={`${head} w-36`}>Who may edit</th>
                  <th className={`${head} w-44`}>Fields hidden here</th>
                  <th className={`${head} text-right`}>Remove</th>
                </tr>
              </thead>
              <tbody>
                {stages.map((stage, index) => (
                  <tr key={`${stage.key}-${index}`} className="border-t border-[var(--border)]">
                    <td className={cell}>
                      <input
                        aria-label="Stage name"
                        className={input}
                        value={stage.label}
                        onChange={(e) => patchStage(index, { label: e.target.value })}
                      />
                    </td>
                    <td className={cell}>
                      <input
                        aria-label="Stage key"
                        className={`${input} font-mono text-xs`}
                        value={stage.key}
                        onChange={(e) => patchStage(index, { key: e.target.value })}
                      />
                    </td>
                    <td className={cell}>
                      <select
                        aria-label="ERP status"
                        className={input}
                        value={stage.docStatus}
                        onChange={(e) => patchStage(index, { docStatus: Number(e.target.value) })}
                      >
                        {DOC_STATUS.map((s) => (
                          <option key={s.value} value={s.value}>
                            {s.label}
                          </option>
                        ))}
                      </select>
                    </td>
                    <td className={cell}>
                      <select
                        aria-label="Who may edit"
                        className={input}
                        value={stage.allowEdit}
                        onChange={(e) => patchStage(index, { allowEdit: e.target.value })}
                      >
                        {props.roles.map((role) => (
                          <option key={role} value={role}>
                            {role || "Anyone with read access"}
                          </option>
                        ))}
                      </select>
                    </td>
                    <td className={cell}>
                      <select
                        aria-label="Fields hidden here"
                        multiple
                        size={3}
                        className={input}
                        value={stage.hiddenFields}
                        onChange={(e) =>
                          patchStage(index, {
                            hiddenFields: [...e.target.selectedOptions].map((o) => o.value),
                          })
                        }
                      >
                        {props.fieldNames.map((field) => (
                          <option key={field} value={field}>
                            {field}
                          </option>
                        ))}
                      </select>
                    </td>
                    <td className={`${cell} text-right`}>
                      <button
                        type="button"
                        aria-label={`Remove ${stage.label}`}
                        className="text-sm text-red-600 hover:text-red-700"
                        onClick={() => removeStage(index)}
                      >
                        ×
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </SectionCard>

      <SectionCard
        title="Moves"
        description="Each move is a button a user sees while the record is in the “from” stage."
        actions={
          <button type="button" className="fo-btn fo-btn-secondary text-xs" onClick={addAction} disabled={!ready}>
            + Add move
          </button>
        }
      >
        {!ready ? null : actions.length === 0 ? (
          <p className="text-sm text-[var(--text-tertiary)]">No moves yet.</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead className="text-[var(--text-secondary)]">
                <tr>
                  <th className={head}>Button label</th>
                  <th className={`${head} w-32`}>From</th>
                  <th className={`${head} w-32`}>To</th>
                  <th className={`${head} w-36`}>Who may press it</th>
                  <th className={`${head} w-44`}>Only when</th>
                  <th className={`${head} w-44`}>Must also do</th>
                  <th className={`${head} w-40`}>If that fails</th>
                  <th className={`${head} text-right`}>Remove</th>
                </tr>
              </thead>
              <tbody>
                {actions.map((action, index) => (
                  <tr key={index} className="border-t border-[var(--border)]">
                    <td className={cell}>
                      <input
                        aria-label="Button label"
                        className={input}
                        value={action.name}
                        placeholder="Approve"
                        onChange={(e) => patchAction(index, { name: e.target.value })}
                      />
                    </td>
                    <td className={cell}>
                      <select
                        aria-label="From stage"
                        className={input}
                        value={action.fromStageKey}
                        onChange={(e) => patchAction(index, { fromStageKey: e.target.value })}
                      >
                        {staleStageOption(action.fromStageKey)}
                        {stageKeys.map((k) => (
                          <option key={k} value={k}>
                            {k}
                          </option>
                        ))}
                      </select>
                    </td>
                    <td className={cell}>
                      <select
                        aria-label="To stage"
                        className={input}
                        value={action.toStageKey}
                        onChange={(e) => patchAction(index, { toStageKey: e.target.value })}
                      >
                        {staleStageOption(action.toStageKey)}
                        {stageKeys.map((k) => (
                          <option key={k} value={k}>
                            {k}
                          </option>
                        ))}
                      </select>
                    </td>
                    <td className={cell}>
                      <select
                        aria-label="Who may press it"
                        className={input}
                        value={action.allowedRole}
                        onChange={(e) => patchAction(index, { allowedRole: e.target.value })}
                      >
                        {props.roles.map((role) => (
                          <option key={role} value={role}>
                            {role || "Anyone with read access"}
                          </option>
                        ))}
                      </select>
                    </td>
                    <td className={cell}>
                      <input
                        aria-label="Condition"
                        className={`${input} font-mono text-xs`}
                        value={action.condition}
                        placeholder="doc.qty &gt; 0"
                        onChange={(e) => patchAction(index, { condition: e.target.value })}
                      />
                    </td>
                    <td className={cell}>
                      <select
                        aria-label="Must also do"
                        className={input}
                        value={action.capabilityKey}
                        onChange={(e) => patchAction(index, { capabilityKey: e.target.value })}
                      >
                        <option value="">Nothing</option>
                        {props.capabilities.map((c) => (
                          <option key={c.key} value={c.key}>
                            {c.label}
                          </option>
                        ))}
                      </select>
                    </td>
                    <td className={cell}>
                      <select
                        aria-label="If that fails"
                        className={input}
                        value={action.gate}
                        onChange={(e) => patchAction(index, { gate: e.target.value })}
                      >
                        {GATES.map((g) => (
                          <option key={g.value} value={g.value}>
                            {g.label}
                          </option>
                        ))}
                      </select>
                    </td>
                    <td className={`${cell} text-right`}>
                      <button
                        type="button"
                        aria-label={`Remove ${action.name || "move"}`}
                        className="text-sm text-red-600 hover:text-red-700"
                        onClick={() => setActions(actions.filter((_, i) => i !== index))}
                      >
                        ×
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </SectionCard>

      <div className="flex flex-wrap items-center gap-2">
        <button type="button" className="fo-btn fo-btn-secondary" disabled={busy !== null} onClick={() => void save()}>
          {busy === "save" ? "Saving…" : "Save"}
        </button>
        <button type="button" className="fo-btn fo-btn-primary" disabled={busy !== null} onClick={() => void publish()}>
          {busy === "publish" ? "Publishing…" : props.publishedAt ? "Publish again" : "Publish to ERPNext"}
        </button>
        <button
          type="button"
          className="fo-btn fo-btn-secondary text-[var(--danger)]"
          disabled={busy !== null}
          onClick={() => void remove()}
        >
          {busy === "delete" ? "Deleting…" : "Delete"}
        </button>
        {props.publishedAt ? (
          <span className="text-xs text-[var(--text-tertiary)]">
            Last published {new Date(props.publishedAt).toLocaleString()}
          </span>
        ) : null}
      </div>
      {message ? <p className="text-sm text-[var(--text-secondary)]">{message}</p> : null}
    </div>
  );
}

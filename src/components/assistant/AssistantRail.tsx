"use client";

import { useState, type ReactNode } from "react";
import { CheckCircle } from "lucide-react";
import { accomplishedTasks } from "@/lib/assistant/mock-data";

type RailTab = {
  id: string;
  label: string;
  render: () => ReactNode;
};

/**
 * Collapsible right rail. Tabs are config-driven so adding a "Context" tab in
 * Phase 2 is a data change, not a refactor. Connectors now live in the composer
 * "+" menu (Claude-style), so the rail is focused on activity.
 */
export function AssistantRail({ open }: { open: boolean }) {
  const tabs: RailTab[] = [
    { id: "activity", label: "Activity", render: () => <ActivityTab /> },
  ];
  const [activeTab, setActiveTab] = useState(tabs[0].id);
  const active = tabs.find((t) => t.id === activeTab) ?? tabs[0];
  const single = tabs.length === 1;

  return (
    <aside
      className={`hidden shrink-0 overflow-hidden transition-[width] duration-200 ease-in-out lg:block ${
        open ? "w-80" : "w-0"
      }`}
      aria-hidden={!open}
    >
      <div className="fo-card flex h-full w-80 flex-col">
        {single ? (
          <div className="shrink-0 border-b border-[var(--border)] px-3.5 py-3 text-[13px] font-semibold text-[var(--text-primary)]">
            {active.label}
          </div>
        ) : (
          <div className="flex shrink-0 gap-1 border-b border-[var(--border)] p-2">
            {tabs.map((tab) => (
              <button
                key={tab.id}
                type="button"
                onClick={() => setActiveTab(tab.id)}
                className={`flex-1 rounded-[var(--radius-sm)] px-3 py-1.5 text-[12.5px] font-medium transition-colors ${
                  tab.id === activeTab
                    ? "bg-[var(--surface-2)] text-[var(--text-primary)]"
                    : "text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
                }`}
              >
                {tab.label}
              </button>
            ))}
          </div>
        )}
        <div className="min-h-0 flex-1 overflow-y-auto p-3">{active.render()}</div>
      </div>
    </aside>
  );
}

function ActivityTab() {
  return (
    <div className="space-y-2">
      <p className="px-1 pb-1 text-[11px] font-semibold uppercase tracking-[0.6px] text-[var(--text-tertiary)]">
        Accomplished Tasks
      </p>
      {accomplishedTasks.map((task) => (
        <div
          key={task.id}
          className="flex items-start gap-2 rounded-[var(--radius-sm)] bg-[var(--surface-2)] p-2.5"
        >
          <CheckCircle className="mt-0.5 h-4 w-4 shrink-0 text-[var(--success)]" aria-hidden />
          <div className="min-w-0 flex-1">
            <p className="text-[12.5px] font-medium leading-snug text-[var(--text-primary)]">
              {task.task}
            </p>
            <p className="mt-0.5 text-[11px] text-[var(--text-tertiary)]">{task.time}</p>
          </div>
        </div>
      ))}
    </div>
  );
}

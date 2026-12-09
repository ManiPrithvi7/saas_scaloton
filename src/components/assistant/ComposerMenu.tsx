"use client";

import { useEffect, useRef, useState } from "react";
import {
  Boxes,
  Camera,
  Check,
  ChevronDown,
  ChevronRight,
  Globe,
  Paperclip,
  Plus,
  Settings2,
  Sparkles,
} from "lucide-react";
import { connectors } from "@/lib/assistant/mock-data";

type ComposerMenuProps = {
  /** Called with files chosen from the "Add files or photos" action. */
  onAddFiles: (files: File[]) => void;
  webSearch: boolean;
  onToggleWebSearch: (value: boolean) => void;
};

/**
 * Claude-style "+" menu for the composer: file upload, connectors/MCPs with
 * on/off toggles, and web search. UI-only — connector toggles are local state.
 */
export function ComposerMenu({ onAddFiles, webSearch, onToggleWebSearch }: ComposerMenuProps) {
  const [open, setOpen] = useState(false);
  const [connectorsOpen, setConnectorsOpen] = useState(false);
  const [enabled, setEnabled] = useState<Record<string, boolean>>(() =>
    Object.fromEntries(connectors.map((c) => [c.id, c.status === "connected"]))
  );

  const rootRef = useRef<HTMLDivElement>(null);
  const fileRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (!open) return;
    function onDown(e: MouseEvent) {
      if (rootRef.current && !rootRef.current.contains(e.target as Node)) {
        setOpen(false);
        setConnectorsOpen(false);
      }
    }
    function onKey(e: KeyboardEvent) {
      if (e.key === "Escape") {
        setOpen(false);
        setConnectorsOpen(false);
      }
    }
    document.addEventListener("mousedown", onDown);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onDown);
      document.removeEventListener("keydown", onKey);
    };
  }, [open]);

  function handleFiles(e: React.ChangeEvent<HTMLInputElement>) {
    const files = Array.from(e.target.files ?? []);
    if (files.length) onAddFiles(files);
    e.target.value = "";
    setOpen(false);
  }

  return (
    <div ref={rootRef} className="relative">
      <input
        ref={fileRef}
        type="file"
        multiple
        className="hidden"
        onChange={handleFiles}
        aria-hidden
      />

      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        aria-label="Add files, connectors and tools"
        aria-haspopup="menu"
        aria-expanded={open}
        className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-[var(--radius-sm)] transition-colors hover:bg-[var(--surface-2)] hover:text-[var(--text-secondary)] ${
          open ? "bg-[var(--surface-2)] text-[var(--text-primary)]" : "text-[var(--text-tertiary)]"
        }`}
      >
        <Plus className={`h-4 w-4 transition-transform ${open ? "rotate-45" : ""}`} aria-hidden />
      </button>

      {open ? (
        <div
          role="menu"
          className="fo-card absolute bottom-full left-0 z-30 mb-2 w-64 overflow-hidden p-1.5 shadow-lg"
        >
          <MenuItem
            icon={Paperclip}
            label="Add files or photos"
            hint="Ctrl+U"
            onClick={() => fileRef.current?.click()}
          />
          <MenuItem icon={Camera} label="Take a screenshot" disabled hint="Soon" />

          <Divider />

          <MenuItem
            icon={Sparkles}
            label="Skills"
            trailing={<ChevronRight className="h-3.5 w-3.5 opacity-50" aria-hidden />}
            disabled
            hint="Soon"
          />

          <button
            type="button"
            role="menuitem"
            onClick={() => setConnectorsOpen((v) => !v)}
            aria-expanded={connectorsOpen}
            className="flex w-full items-center gap-2.5 rounded-[var(--radius-sm)] px-2.5 py-2 text-left text-[13px] text-[var(--text-primary)] transition-colors hover:bg-[var(--surface-2)]"
          >
            <Boxes className="h-4 w-4 shrink-0 text-[var(--text-tertiary)]" aria-hidden />
            <span className="flex-1">Connectors &amp; MCP</span>
            {connectorsOpen ? (
              <ChevronDown className="h-3.5 w-3.5 opacity-50" aria-hidden />
            ) : (
              <ChevronRight className="h-3.5 w-3.5 opacity-50" aria-hidden />
            )}
          </button>

          {connectorsOpen ? (
            <div className="mb-1 ml-2 space-y-0.5 border-l border-[var(--border)] pl-2">
              {connectors.map((c) => {
                const Icon = c.icon;
                const on = enabled[c.id];
                return (
                  <button
                    key={c.id}
                    type="button"
                    role="menuitemcheckbox"
                    aria-checked={on}
                    onClick={() => setEnabled((prev) => ({ ...prev, [c.id]: !prev[c.id] }))}
                    className="flex w-full items-center gap-2.5 rounded-[var(--radius-sm)] px-2.5 py-1.5 text-left text-[12.5px] text-[var(--text-primary)] transition-colors hover:bg-[var(--surface-2)]"
                  >
                    <Icon className="h-3.5 w-3.5 shrink-0 text-[var(--ai)]" aria-hidden />
                    <span className="flex-1 truncate">{c.name}</span>
                    <Switch on={on} />
                  </button>
                );
              })}
              <MenuItem icon={Settings2} label="Manage connectors" disabled hint="Soon" small />
              <MenuItem icon={Plus} label="Add connector" disabled hint="Soon" small />
            </div>
          ) : null}

          <Divider />

          <button
            type="button"
            role="menuitemcheckbox"
            aria-checked={webSearch}
            onClick={() => onToggleWebSearch(!webSearch)}
            className="flex w-full items-center gap-2.5 rounded-[var(--radius-sm)] px-2.5 py-2 text-left text-[13px] text-[var(--text-primary)] transition-colors hover:bg-[var(--surface-2)]"
          >
            <Globe className="h-4 w-4 shrink-0 text-[var(--text-tertiary)]" aria-hidden />
            <span className="flex-1">Web search</span>
            {webSearch ? (
              <Check className="h-4 w-4 text-[var(--accent)]" aria-hidden />
            ) : null}
          </button>
        </div>
      ) : null}
    </div>
  );
}

function MenuItem({
  icon: Icon,
  label,
  hint,
  trailing,
  onClick,
  disabled = false,
  small = false,
}: {
  icon: typeof Plus;
  label: string;
  hint?: string;
  trailing?: React.ReactNode;
  onClick?: () => void;
  disabled?: boolean;
  small?: boolean;
}) {
  return (
    <button
      type="button"
      role="menuitem"
      onClick={onClick}
      disabled={disabled}
      className={`flex w-full items-center gap-2.5 rounded-[var(--radius-sm)] px-2.5 text-left text-[var(--text-primary)] transition-colors enabled:hover:bg-[var(--surface-2)] disabled:cursor-default disabled:text-[var(--text-tertiary)] ${
        small ? "py-1.5 text-[12.5px]" : "py-2 text-[13px]"
      }`}
    >
      <Icon
        className={`shrink-0 text-[var(--text-tertiary)] ${small ? "h-3.5 w-3.5" : "h-4 w-4"}`}
        aria-hidden
      />
      <span className="flex-1">{label}</span>
      {trailing}
      {hint ? <span className="text-[10.5px] text-[var(--text-tertiary)]">{hint}</span> : null}
    </button>
  );
}

function Divider() {
  return <div className="my-1 h-px bg-[var(--border)]" />;
}

function Switch({ on }: { on: boolean }) {
  return (
    <span
      className={`relative inline-flex h-4 w-7 shrink-0 items-center rounded-full transition-colors ${
        on ? "bg-[var(--ai)]" : "bg-[var(--border-strong)]"
      }`}
      aria-hidden
    >
      <span
        className={`inline-block h-3 w-3 transform rounded-full bg-white transition-transform ${
          on ? "translate-x-3.5" : "translate-x-0.5"
        }`}
      />
    </span>
  );
}

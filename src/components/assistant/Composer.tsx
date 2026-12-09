"use client";

import { Send, X } from "lucide-react";
import { useState, type KeyboardEvent } from "react";
import { SuggestionChips } from "./SuggestionChips";
import { ComposerMenu } from "./ComposerMenu";
import type { Suggestion } from "@/lib/assistant/mock-data";

type ComposerProps = {
  value: string;
  onChange: (value: string) => void;
  onSend: () => void;
  /** Show quick-action chips (empty/home state only). */
  showSuggestions?: boolean;
  onSelectSuggestion?: (suggestion: Suggestion) => void;
  disabled?: boolean;
  placeholder?: string;
};

type Attachment = { id: string; name: string };

/**
 * Chat composer: attachment chips + textarea + send button, plus a Claude-style
 * "+" menu (file upload, connectors/MCP toggles, web search). Enter sends,
 * Shift+Enter inserts a newline. Attachments/connectors are UI-only mocks.
 */
export function Composer({
  value,
  onChange,
  onSend,
  showSuggestions = false,
  onSelectSuggestion,
  disabled = false,
  placeholder = "Ask anything, or describe a task…",
}: ComposerProps) {
  const [attachments, setAttachments] = useState<Attachment[]>([]);
  const [webSearch, setWebSearch] = useState(false);

  function handleKeyDown(e: KeyboardEvent<HTMLTextAreaElement>) {
    if (e.key === "Enter" && !e.shiftKey) {
      e.preventDefault();
      onSend();
      setAttachments([]);
    }
  }

  function addFiles(files: File[]) {
    setAttachments((prev) => [
      ...prev,
      ...files.map((f, i) => ({ id: `${Date.now()}-${i}-${f.name}`, name: f.name })),
    ]);
  }

  function removeAttachment(id: string) {
    setAttachments((prev) => prev.filter((a) => a.id !== id));
  }

  function handleSend() {
    onSend();
    setAttachments([]);
  }

  return (
    <div className="space-y-3">
      <div className="fo-card p-2">
        {attachments.length > 0 ? (
          <div className="mb-2 flex flex-wrap gap-1.5 px-1">
            {attachments.map((a) => (
              <span
                key={a.id}
                className="inline-flex max-w-[12rem] items-center gap-1.5 rounded-full bg-[var(--surface-2)] py-1 pl-2.5 pr-1.5 text-[11.5px] text-[var(--text-secondary)]"
              >
                <span className="truncate">{a.name}</span>
                <button
                  type="button"
                  onClick={() => removeAttachment(a.id)}
                  aria-label={`Remove ${a.name}`}
                  className="flex h-4 w-4 items-center justify-center rounded-full text-[var(--text-tertiary)] hover:bg-[var(--border)] hover:text-[var(--text-primary)]"
                >
                  <X className="h-3 w-3" aria-hidden />
                </button>
              </span>
            ))}
          </div>
        ) : null}

        <div className="flex items-end gap-2">
          <ComposerMenu
            onAddFiles={addFiles}
            webSearch={webSearch}
            onToggleWebSearch={setWebSearch}
          />

          <textarea
            value={value}
            onChange={(e) => onChange(e.target.value)}
            onKeyDown={handleKeyDown}
            rows={1}
            placeholder={placeholder}
            className="max-h-40 min-h-[2.25rem] flex-1 resize-none bg-transparent py-2 text-[13.5px] leading-relaxed text-[var(--text-primary)] outline-none placeholder:text-[var(--text-tertiary)]"
          />

          <button
            type="button"
            onClick={handleSend}
            disabled={disabled || !value.trim()}
            aria-label="Send message"
            className="fo-btn fo-btn-primary h-9 w-9 shrink-0 !p-0 disabled:cursor-not-allowed disabled:opacity-40"
          >
            <Send className="h-4 w-4" aria-hidden />
          </button>
        </div>

        {webSearch ? (
          <div className="mt-1.5 px-1 text-[11px] text-[var(--ai)]">Web search enabled</div>
        ) : null}
      </div>

      {showSuggestions && onSelectSuggestion ? (
        <SuggestionChips onSelect={onSelectSuggestion} />
      ) : null}
    </div>
  );
}

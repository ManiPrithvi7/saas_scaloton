"use client";

import { Sparkles } from "lucide-react";

/** Animated three-dot indicator shown while the assistant "thinks". */
export function TypingIndicator() {
  return (
    <div className="flex items-start gap-3">
      <div className="mt-0.5 flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-[var(--ai-light)] text-[var(--ai)]">
        <Sparkles className="h-4 w-4" aria-hidden />
      </div>
      <div
        className="flex items-center gap-1 rounded-[var(--radius)] bg-[var(--surface-2)] px-3 py-3"
        aria-label="Assistant is typing"
        role="status"
      >
        {[0, 1, 2].map((i) => (
          <span
            key={i}
            className="h-1.5 w-1.5 animate-bounce rounded-full bg-[var(--text-tertiary)]"
            style={{ animationDelay: `${i * 0.15}s` }}
          />
        ))}
      </div>
    </div>
  );
}

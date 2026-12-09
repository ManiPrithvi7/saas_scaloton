"use client";

import { Sparkles } from "lucide-react";
import type { ChatMessageData } from "@/lib/assistant/mock-data";

/** Renders a single chat message — assistant (left + avatar) or user (right bubble). */
export function ChatMessage({ message }: { message: ChatMessageData }) {
  const isUser = message.role === "user";

  if (isUser) {
    return (
      <div className="flex justify-end">
        <div className="max-w-[85%] rounded-[var(--radius)] bg-[var(--surface-2)] px-3.5 py-2.5">
          <p className="whitespace-pre-wrap text-[13.5px] leading-relaxed text-[var(--text-primary)]">
            {message.text}
          </p>
          <p className="mt-1 text-[11px] text-[var(--text-tertiary)]">{message.time}</p>
        </div>
      </div>
    );
  }

  return (
    <div className="flex items-start gap-3">
      <div className="mt-0.5 flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-[var(--ai-light)] text-[var(--ai)]">
        <Sparkles className="h-4 w-4" aria-hidden />
      </div>
      <div className="min-w-0 flex-1">
        <p className="whitespace-pre-wrap text-[13.5px] leading-relaxed text-[var(--text-primary)]">
          {message.text}
        </p>
        <p className="mt-1 text-[11px] text-[var(--text-tertiary)]">{message.time}</p>
      </div>
    </div>
  );
}

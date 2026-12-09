"use client";

import { useEffect, useRef, useState } from "react";
import { PanelRight, Sparkles } from "lucide-react";
import { ChatMessage } from "./ChatMessage";
import { Composer } from "./Composer";
import { TypingIndicator } from "./TypingIndicator";
import { AssistantRail } from "./AssistantRail";
import {
  cannedReply,
  greetingForName,
  nowTime,
  seedGreeting,
  type ChatMessageData,
  type Suggestion,
} from "@/lib/assistant/mock-data";

/** Client orchestrator for the AI Assistant page. UI-only with mocked replies. */
export function AssistantView({ name }: { name?: string | null }) {
  const [messages, setMessages] = useState<ChatMessageData[]>([]);
  const [input, setInput] = useState("");
  const [railOpen, setRailOpen] = useState(true);
  const [typing, setTyping] = useState(false);

  const scrollRef = useRef<HTMLDivElement>(null);
  const timeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const hasConversation = messages.length > 0;

  useEffect(() => {
    scrollRef.current?.scrollTo({ top: scrollRef.current.scrollHeight, behavior: "smooth" });
  }, [messages, typing]);

  useEffect(() => {
    return () => {
      if (timeoutRef.current) clearTimeout(timeoutRef.current);
    };
  }, []);

  function send(text: string) {
    const trimmed = text.trim();
    if (!trimmed || typing) return;

    const userMessage: ChatMessageData = {
      id: `u-${Date.now()}`,
      role: "user",
      text: trimmed,
      time: nowTime(),
    };

    // Seed the greeting on the first user message so the assistant has context.
    setMessages((prev) =>
      prev.length === 0 ? [seedGreeting(name), userMessage] : [...prev, userMessage]
    );
    setInput("");
    setTyping(true);

    timeoutRef.current = setTimeout(() => {
      setMessages((prev) => [
        ...prev,
        { id: `a-${Date.now()}`, role: "assistant", text: cannedReply, time: nowTime() },
      ]);
      setTyping(false);
    }, 800);
  }

  function handleSuggestion(suggestion: Suggestion) {
    send(suggestion.label);
  }

  return (
    <div className="flex h-[calc(100vh-52px-3rem)] gap-4">
      <div className="flex min-w-0 flex-1 flex-col">
        <div className="mb-3 flex shrink-0 items-center justify-between">
          <h1 className="flex items-center gap-2 text-lg font-semibold tracking-[-0.3px]">
            <span className="flex h-7 w-7 items-center justify-center rounded-[var(--radius-sm)] bg-[var(--ai-light)] text-[var(--ai)]">
              <Sparkles className="h-4 w-4" aria-hidden />
            </span>
            AI Assistant
          </h1>
          <button
            type="button"
            onClick={() => setRailOpen((v) => !v)}
            aria-label={railOpen ? "Hide panel" : "Show panel"}
            aria-pressed={railOpen}
            className={`flex h-8 w-8 items-center justify-center rounded-[var(--radius-sm)] border border-[var(--border)] transition-colors hover:bg-[var(--surface-2)] hover:text-[var(--text-primary)] ${
              railOpen ? "text-[var(--text-primary)]" : "text-[var(--text-secondary)]"
            }`}
          >
            <PanelRight className="h-4 w-4" aria-hidden />
          </button>
        </div>

        {hasConversation ? (
          <div className="mx-auto flex min-h-0 w-full max-w-3xl flex-1 flex-col">
            <div ref={scrollRef} className="min-h-0 flex-1 space-y-5 overflow-y-auto pb-4 pr-1">
              {messages.map((m) => (
                <ChatMessage key={m.id} message={m} />
              ))}
              {typing ? <TypingIndicator /> : null}
            </div>
            <div className="shrink-0 pt-2">
              <Composer
                value={input}
                onChange={setInput}
                onSend={() => send(input)}
                disabled={typing}
              />
            </div>
          </div>
        ) : (
          <div className="flex min-h-0 flex-1 flex-col items-center justify-center">
            <div className="w-full max-w-2xl">
              <h2 className="mb-1.5 text-center text-2xl font-semibold tracking-[-0.4px] text-[var(--text-primary)]">
                {greetingForName(name)}
              </h2>
              <p className="mb-6 text-center text-sm text-[var(--text-secondary)]">
                How can I help you with your ERP today?
              </p>
              <Composer
                value={input}
                onChange={setInput}
                onSend={() => send(input)}
                showSuggestions
                onSelectSuggestion={handleSuggestion}
              />
            </div>
          </div>
        )}
      </div>

      <AssistantRail open={railOpen} />
    </div>
  );
}

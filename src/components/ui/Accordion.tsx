"use client";

import { useId, type ReactNode } from "react";

export interface AccordionProps {
  title: ReactNode;
  open: boolean;
  onToggle: () => void;
  children: ReactNode;
  /** Optional trailing element rendered in the header (e.g. count badge). */
  meta?: ReactNode;
}

/**
 * Minimal, accessible accordion section.
 * - Header is a real <button> with aria-expanded / aria-controls.
 * - Panel is a role="region" labelled by the header.
 * - Enter/Space toggle natively (button), with a visible focus ring.
 */
export function Accordion({ title, open, onToggle, children, meta }: AccordionProps) {
  const baseId = useId();
  const headerId = `${baseId}-header`;
  const panelId = `${baseId}-panel`;

  return (
    <div>
      <h3 className="m-0">
        <button
          type="button"
          id={headerId}
          aria-expanded={open}
          aria-controls={panelId}
          onClick={onToggle}
          className="flex w-full items-center gap-2 rounded-[var(--radius-sm)] px-3 py-2 text-left text-[10px] font-semibold uppercase tracking-[0.8px] text-[var(--text-tertiary)] outline-none hover:text-[var(--text-secondary)] focus-visible:ring-2 focus-visible:ring-[var(--accent)]"
        >
          <span
            aria-hidden="true"
            className={`text-[9px] transition-transform duration-150 ${open ? "rotate-90" : ""}`}
          >
            ▸
          </span>
          <span className="flex-1">{title}</span>
          {meta}
        </button>
      </h3>
      <div
        id={panelId}
        role="region"
        aria-labelledby={headerId}
        hidden={!open}
        className="space-y-1 pb-1"
      >
        {children}
      </div>
    </div>
  );
}

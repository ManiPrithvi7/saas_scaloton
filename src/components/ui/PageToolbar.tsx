import type { ReactNode } from "react";

export interface PageToolbarProps {
  /** Left side, typically a search input. */
  children?: ReactNode;
  /** Right side, typically filters / actions. */
  actions?: ReactNode;
  ariaLabel?: string;
  className?: string;
}

/**
 * Standard list toolbar row: primary control (search) on the left, secondary
 * controls (filters, page size, column toggles) on the right.
 */
export function PageToolbar({ children, actions, ariaLabel, className = "" }: PageToolbarProps) {
  return (
    <div
      role="toolbar"
      aria-label={ariaLabel ?? "Toolbar"}
      className={`mb-4 flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between ${className}`}
    >
      <div className="flex flex-1 flex-wrap items-center gap-2">{children}</div>
      {actions ? (
        <div className="flex flex-wrap items-center gap-2">{actions}</div>
      ) : null}
    </div>
  );
}

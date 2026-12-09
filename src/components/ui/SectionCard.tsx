import type { ReactNode } from "react";

export interface SectionCardProps {
  title?: ReactNode;
  description?: ReactNode;
  /** Header-right slot (e.g. an action button). */
  actions?: ReactNode;
  children: ReactNode;
  /** Shown instead of children when there is no content. */
  empty?: ReactNode;
  isEmpty?: boolean;
  className?: string;
  bodyClassName?: string;
}

/**
 * Titled content section built on the FlowOS `fo-card` surface. Used to group
 * settings and detail content in a consistent Zoho-style card.
 */
export function SectionCard({
  title,
  description,
  actions,
  children,
  empty,
  isEmpty = false,
  className = "",
  bodyClassName = "",
}: SectionCardProps) {
  return (
    <section className={`fo-card ${className}`}>
      {title || actions || description ? (
        <div className="fo-card-header">
          <div className="min-w-0">
            {title ? (
              <h2 className="text-[15px] font-medium text-[var(--text-primary)]">{title}</h2>
            ) : null}
            {description ? (
              <p className="mt-0.5 text-[13px] text-[var(--text-secondary)]">{description}</p>
            ) : null}
          </div>
          {actions ? <div className="flex items-center gap-2">{actions}</div> : null}
        </div>
      ) : null}
      <div className={`fo-card-body ${bodyClassName}`}>
        {isEmpty
          ? empty ?? (
              <p className="py-6 text-center text-sm text-[var(--text-tertiary)]">
                Nothing here yet.
              </p>
            )
          : children}
      </div>
    </section>
  );
}

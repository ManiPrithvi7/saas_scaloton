import Link from "next/link";
import { Fragment, type ReactNode } from "react";

export interface BreadcrumbItem {
  label: string;
  href?: string;
}

export interface PageHeaderProps {
  title: ReactNode;
  description?: ReactNode;
  breadcrumb?: BreadcrumbItem[];
  actions?: ReactNode;
  /** Renders a skeleton header while async title/description loads. */
  isLoading?: boolean;
  /** Accessible label for the header landmark; defaults to the string title. */
  ariaLabel?: string;
  className?: string;
}

/**
 * Zoho-style page header bar: optional breadcrumb, title + description on the
 * left, actions on the right. Theming via FlowOS tokens only.
 */
export function PageHeader({
  title,
  description,
  breadcrumb,
  actions,
  isLoading = false,
  ariaLabel,
  className = "",
}: PageHeaderProps) {
  if (isLoading) {
    return (
      <div className={`mb-6 ${className}`} aria-busy="true">
        <div className="h-6 w-48 rounded bg-[var(--surface-2)]" />
        <div className="mt-2 h-4 w-72 rounded bg-[var(--surface-2)]" />
      </div>
    );
  }

  return (
    <header
      aria-label={ariaLabel ?? (typeof title === "string" ? title : undefined)}
      className={`mb-6 flex flex-col gap-4 sm:flex-row sm:items-start sm:justify-between ${className}`}
    >
      <div className="min-w-0">
        {breadcrumb && breadcrumb.length > 0 ? (
          <nav aria-label="Breadcrumb" className="mb-1.5">
            <ol className="flex flex-wrap items-center gap-1 text-[12px] text-[var(--text-tertiary)]">
              {breadcrumb.map((item, i) => {
                const last = i === breadcrumb.length - 1;
                return (
                  <Fragment key={`${item.label}-${i}`}>
                    <li className="min-w-0 truncate">
                      {item.href && !last ? (
                        <Link
                          href={item.href}
                          className="hover:text-[var(--text-secondary)] hover:underline"
                        >
                          {item.label}
                        </Link>
                      ) : (
                        <span className={last ? "text-[var(--text-secondary)]" : undefined}>
                          {item.label}
                        </span>
                      )}
                    </li>
                    {!last ? (
                      <li aria-hidden="true" className="opacity-60">
                        /
                      </li>
                    ) : null}
                  </Fragment>
                );
              })}
            </ol>
          </nav>
        ) : null}
        <h1 className="text-xl font-semibold tracking-[-0.3px] text-[var(--text-primary)] sm:text-2xl">
          {title}
        </h1>
        {description ? (
          <p className="mt-1 text-sm text-[var(--text-secondary)]">{description}</p>
        ) : null}
      </div>
      {actions ? <div className="flex flex-wrap items-center gap-2">{actions}</div> : null}
    </header>
  );
}

import type { ButtonHTMLAttributes, ReactNode } from "react";

export type LoadingButtonProps = ButtonHTMLAttributes<HTMLButtonElement> & {
  loading?: boolean;
  loadingLabel?: ReactNode;
};

/** ponytail: CSS-only spinner, no icon library */
export function LoadingButton({
  loading = false,
  loadingLabel,
  children,
  disabled,
  className = "",
  type = "button",
  ...rest
}: LoadingButtonProps) {
  return (
    <button
      type={type}
      disabled={disabled || loading}
      aria-busy={loading || undefined}
      className={`${className}${loading ? " fo-btn--loading" : ""}`.trim()}
      {...rest}
    >
      {loading ? (
        <>
          <span className="fo-btn-spinner" aria-hidden="true" />
          {loadingLabel ?? children}
        </>
      ) : (
        children
      )}
    </button>
  );
}

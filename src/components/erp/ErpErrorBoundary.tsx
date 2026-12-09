"use client";

import { Component, type ErrorInfo, type ReactNode } from "react";

interface Props {
  children: ReactNode;
  fallbackTitle?: string;
  onRetry?: () => void;
}

interface State {
  hasError: boolean;
  message: string | null;
}

/**
 * Catches render errors from meta-driven ERP views so a failed field renderer
 * does not white-screen the whole dashboard shell.
 */
export class ErpErrorBoundary extends Component<Props, State> {
  constructor(props: Props) {
    super(props);
    this.state = { hasError: false, message: null };
  }

  static getDerivedStateFromError(err: Error): State {
    return { hasError: true, message: err.message };
  }

  componentDidCatch(err: Error, info: ErrorInfo): void {
    console.error("[ErpErrorBoundary]", err, info.componentStack);
  }

  render(): ReactNode {
    if (this.state.hasError) {
      return (
        <div className="fo-card p-6 border-[var(--danger-border)]">
          <h2 className="text-lg font-semibold text-[var(--danger)]">
            {this.props.fallbackTitle ?? "Something went wrong loading this form"}
          </h2>
          <p className="mt-2 text-sm text-[var(--danger)]/90">
            {this.state.message ?? "Unknown error"}
          </p>
          <button
            type="button"
            className="mt-4 fo-btn px-3 py-1.5 text-sm"
            onClick={() => {
              this.setState({ hasError: false, message: null });
              this.props.onRetry?.();
            }}
          >
            Try again
          </button>
        </div>
      );
    }
    return this.props.children;
  }
}

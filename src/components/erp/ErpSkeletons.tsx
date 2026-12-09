export function ListSkeleton({ rows = 8 }: { rows?: number }) {
  return (
    <div className="overflow-x-auto rounded-md border border-[var(--border)] bg-[var(--surface)]">
      <div className="min-w-full divide-y divide-[var(--border)]">
        <div className="flex gap-4 bg-[var(--surface-2)] px-4 py-3">
          {Array.from({ length: 5 }).map((_, i) => (
            <div key={i} className="h-4 flex-1 animate-pulse rounded bg-[var(--border)]/60" />
          ))}
        </div>
        {Array.from({ length: rows }).map((_, r) => (
          <div key={r} className="flex gap-4 px-4 py-3">
            {Array.from({ length: 5 }).map((_, c) => (
              <div key={c} className="h-4 flex-1 animate-pulse rounded bg-[var(--surface-2)]" />
            ))}
          </div>
        ))}
      </div>
    </div>
  );
}

export function DetailSkeleton() {
  return (
    <div className="space-y-6 animate-pulse">
      <div className="h-4 w-64 rounded bg-[var(--border)]/60" />
      <div className="h-10 w-full max-w-xl rounded bg-[var(--border)]/60" />
      <div className="grid gap-4 md:grid-cols-2">
        {Array.from({ length: 6 }).map((_, i) => (
          <div key={i} className="space-y-2">
            <div className="h-3 w-24 rounded bg-[var(--border)]/60" />
            <div className="h-10 w-full rounded-md bg-[var(--surface-2)]" />
          </div>
        ))}
      </div>
    </div>
  );
}

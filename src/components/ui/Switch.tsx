"use client";

type SwitchProps = {
  checked: boolean;
  onChange: (next: boolean) => void;
  label: string;
  hint?: string;
  disabled?: boolean;
};

/** Accessible on/off control; the whole row is clickable because the input sits in a label. */
export function Switch({ checked, onChange, label, hint, disabled }: SwitchProps) {
  return (
    <label className={`flex items-center gap-2.5 ${disabled ? "opacity-50" : "cursor-pointer"}`}>
      <span className="relative inline-flex h-5 w-9 shrink-0 items-center">
        <input
          type="checkbox"
          className="peer sr-only"
          checked={checked}
          disabled={disabled}
          onChange={(e) => onChange(e.target.checked)}
        />
        <span
          aria-hidden
          className="h-5 w-9 rounded-full border border-[var(--border)] bg-[var(--surface-2)] transition-colors peer-checked:border-[var(--accent)] peer-checked:bg-[var(--accent)]/30 peer-focus-visible:outline peer-focus-visible:outline-2 peer-focus-visible:outline-[var(--accent)]"
        />
        <span
          aria-hidden
          className="pointer-events-none absolute left-0.5 h-4 w-4 rounded-full bg-[var(--text-tertiary)] transition-transform peer-checked:translate-x-4 peer-checked:bg-[var(--accent)]"
        />
      </span>
      <span className="min-w-0">
        <span className="block text-sm text-[var(--text-primary)]">{label}</span>
        {hint ? (
          <span className="block text-[11px] text-[var(--text-tertiary)]">{hint}</span>
        ) : null}
      </span>
    </label>
  );
}

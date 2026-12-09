"use client";

type ModuleOption = { slug: string; label: string };

type ModuleAccessEditorProps = {
  modules: ModuleOption[];
  selected: string[] | null;
  onChange: (access: string[] | null) => void;
};

export function ModuleAccessEditor({ modules, selected, onChange }: ModuleAccessEditorProps) {
  const allAccess = selected === null;

  return (
    <div className="space-y-2">
      <label className="flex items-center gap-2 text-sm">
        <input
          type="checkbox"
          checked={allAccess}
          onChange={(e) => onChange(e.target.checked ? null : modules.map((m) => m.slug))}
        />
        Access to all modules
      </label>
      {!allAccess && (
        <div className="grid grid-cols-2 gap-2 pl-6">
          {modules.map((mod) => (
            <label key={mod.slug} className="flex items-center gap-2 text-sm">
              <input
                type="checkbox"
                checked={selected?.includes(mod.slug) ?? false}
                onChange={(e) => {
                  const current = selected ?? [];
                  const next = e.target.checked
                    ? [...current, mod.slug]
                    : current.filter((s) => s !== mod.slug);
                  onChange(next.length === 0 ? [] : next);
                }}
              />
              {mod.label}
            </label>
          ))}
        </div>
      )}
    </div>
  );
}

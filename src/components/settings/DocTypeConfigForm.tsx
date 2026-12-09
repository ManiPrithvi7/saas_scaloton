"use client";

import { useId, useMemo } from "react";
import { LoadingButton } from "@/components/ui/LoadingButton";
import { TabPanel, Tabs, useUrlTab, type TabItem } from "@/components/ui/Tabs";
import { DefaultsEditor } from "@/components/settings/DefaultsEditor";
import { FieldDualList } from "@/components/settings/FieldDualList";
import { FormLayoutEditor } from "@/components/settings/FormLayoutEditor";
import { useEntityConfig } from "@/components/settings/use-entity-config";
import { linkTargetsFromMeta, type MetaLinkTarget } from "@/lib/erpnext/meta-link-targets";
import { UX_TERMS, entityDisplayName, fieldDisplayName } from "@/lib/ux/terms";

type DocTypeConfigFormProps = {
  doctypeName: string;
  /** Starting values from company setup; shown, never written by this screen. */
  inheritedDefaults: Record<string, unknown>;
  onSaved: () => void;
};

/** Both field tabs need meta; a failed meta read must not leave a blank panel. */
function FieldsBoundary({
  loading,
  failed,
  onRetry,
  children,
}: {
  loading: boolean;
  failed: boolean;
  onRetry: () => void;
  children: React.ReactNode;
}) {
  if (loading) return <p className="text-sm text-[var(--text-secondary)]">Loading fields…</p>;
  if (failed) {
    return (
      <div className="space-y-2">
        <p className="text-sm text-[var(--text-secondary)]">
          Your ERP’s field list for this entity did not load, so there is nothing to arrange yet.
        </p>
        <button type="button" className="fo-btn text-sm" onClick={onRetry}>
          Try again
        </button>
      </div>
    );
  }
  return <>{children}</>;
}

/** Read-only view of where this entity's own Link fields point. */
const VISIBLE_LINK_TARGETS = 12;

function LinkTargetsSummary({ targets }: { targets: MetaLinkTarget[] }) {
  if (targets.length === 0) return null;
  const shown = targets.slice(0, VISIBLE_LINK_TARGETS);
  return (
    <section className="border-t border-[var(--border)] pt-3">
      <h3 className="mb-1 text-sm font-medium text-[var(--text-primary)]">Linked records</h3>
      <p className="mb-2 text-xs text-[var(--text-tertiary)]">
        Other records this one can point at, through its own fields. Those fields live in your ERP,
        so adding or removing one is done there.
      </p>
      <ul className="space-y-1">
        {shown.map((target) => (
          <li key={target.doctype} className="flex flex-wrap items-baseline gap-x-2 text-sm">
            <span className="text-[var(--text-primary)]">{entityDisplayName(target.doctype)}</span>
            <span className="text-xs text-[var(--text-tertiary)]">
              {target.via.length ? `on ${target.via.join(", ")}` : "no labelled field"}
            </span>
          </li>
        ))}
      </ul>
      {targets.length > shown.length ? (
        <p className="mt-1 text-xs text-[var(--text-tertiary)]">
          {targets.length - shown.length} more.
        </p>
      ) : null}
    </section>
  );
}

export function DocTypeConfigForm({
  doctypeName,
  inheritedDefaults,
  onSaved,
}: DocTypeConfigFormProps) {
  const config = useEntityConfig(doctypeName, onSaved);
  const baseId = useId();

  const tabs = useMemo<TabItem[]>(
    () => [
      { id: "columns", label: UX_TERMS.tableColumns },
      { id: "layout", label: UX_TERMS.formLayout },
      { id: "defaults", label: UX_TERMS.defaults },
    ],
    []
  );
  const [active, select] = useUrlTab(tabs, "columns");

  const columnCount = config.listFields.length;

  const linkTargets = useMemo(
    () => linkTargetsFromMeta(config.metaFields, fieldDisplayName),
    [config.metaFields]
  );

  return (
    <div className="space-y-4">
      {config.error ? (
        <p role="alert" className="text-sm text-[var(--danger)]">
          {config.error}
        </p>
      ) : null}

      <Tabs tabs={tabs} value={active} onChange={select} label="Entity settings" baseId={baseId} />

      <TabPanel id="columns" active={active === "columns"} baseId={baseId}>
        <FieldsBoundary loading={config.loading} failed={!config.metaLoaded} onRetry={config.reload}>
          <FieldDualList
            fields={config.columnFields}
            value={config.listFields}
            onChange={config.setListFields}
            label={UX_TERMS.tableColumns}
            hint={
              columnCount
                ? `${columnCount} column${columnCount === 1 ? "" : "s"} on the list for everyone in your company.`
                : "Leave it empty to use the columns your ERP picks by default."
            }
            availableHeading="Available fields"
            selectedHeading="Visible columns"
            pinned={["name"]}
            unmatched={config.unmatched.listFields}
          />
        </FieldsBoundary>
      </TabPanel>

      <TabPanel id="layout" active={active === "layout"} baseId={baseId}>
        <FieldsBoundary loading={config.loading} failed={!config.metaLoaded} onRetry={config.reload}>
          <FormLayoutEditor
            fields={config.metaFields}
            hiddenFields={config.hiddenFields}
            onToggleHidden={config.toggleHidden}
            requiredFieldNames={config.requiredFieldNames}
            sectionOrder={config.sectionOrder}
            onSectionOrderChange={config.setSectionOrder}
            unmatched={config.unmatched.hiddenFields}
          />
        </FieldsBoundary>
      </TabPanel>

      <TabPanel id="defaults" active={active === "defaults"} baseId={baseId}>
        <FieldsBoundary loading={config.loading} failed={!config.metaLoaded} onRetry={config.reload}>
          <DefaultsEditor
            fields={config.metaFields}
            explicit={config.defaults}
            inherited={inheritedDefaults}
            onChange={config.setDefaults}
            doctypeName={doctypeName}
          />
        </FieldsBoundary>
      </TabPanel>

      <div className="flex items-center gap-2 border-t border-[var(--border)] pt-3">
        <LoadingButton
          type="button"
          onClick={() => void config.save()}
          loading={config.saving}
          loadingLabel="Saving…"
          className="fo-btn fo-btn-primary text-sm disabled:opacity-50"
        >
          Save
        </LoadingButton>
        {config.hasConfig ? (
          <button
            type="button"
            onClick={() => void config.reset()}
            disabled={config.saving}
            className="fo-btn text-sm disabled:opacity-50"
          >
            Reset to defaults
          </button>
        ) : null}
      </div>

      <LinkTargetsSummary targets={linkTargets} />
    </div>
  );
}

"use client";

import { useRouter } from "next/navigation";
import { DocTypeConfigForm } from "@/components/settings/DocTypeConfigForm";
import { PageHeader } from "@/components/ui/PageHeader";
import { SectionCard } from "@/components/ui/SectionCard";

type EntityConfigProps = {
  moduleSlug: string;
  moduleLabel: string;
  entityLabel: string;
  doctypeName: string;
  /** Company-setup values the defaults tab shows as inherited. */
  inheritedDefaults: Record<string, unknown>;
};

export function EntityConfig({
  moduleSlug,
  moduleLabel,
  entityLabel,
  doctypeName,
  inheritedDefaults,
}: EntityConfigProps) {
  const router = useRouter();

  return (
    <div className="space-y-6">
      <PageHeader
        title={entityLabel}
        description="Choose which columns appear in the list, which fields your team sees on the form, and what new records start with."
        breadcrumb={[
          { label: "Settings", href: "/dashboard/settings" },
          { label: "Modules", href: "/dashboard/settings/modules" },
          { label: moduleLabel, href: `/dashboard/settings/modules/${encodeURIComponent(moduleSlug)}` },
          { label: entityLabel },
        ]}
      />

      <SectionCard>
        <DocTypeConfigForm
          doctypeName={doctypeName}
          inheritedDefaults={inheritedDefaults}
          onSaved={() => router.refresh()}
        />
      </SectionCard>
    </div>
  );
}

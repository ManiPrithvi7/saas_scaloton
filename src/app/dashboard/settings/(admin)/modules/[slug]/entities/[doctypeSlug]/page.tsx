import { notFound } from "next/navigation";
import { getAppSession } from "@/lib/auth";
import { EntityConfig } from "@/components/settings/EntityConfig";
import { getInheritedErpDefaults, getSettingsModuleDetail } from "@/lib/settings/settings-tree";

type PageProps = { params: Promise<{ slug: string; doctypeSlug: string }> };

export default async function EntityConfigPage({ params }: PageProps) {
  const { slug, doctypeSlug } = await params;
  const session = await getAppSession();
  if (!session) notFound();

  const detail = await getSettingsModuleDetail(session, slug);
  const entity = detail?.entities.find((e) => e.slug === doctypeSlug);
  // Unpublished drafts have no ERPNext side, so there is nothing to configure yet.
  if (!detail || !entity?.doctypeName) notFound();

  const inheritedDefaults = await getInheritedErpDefaults(session, entity.doctypeName);

  return (
    <EntityConfig
      moduleSlug={detail.slug}
      moduleLabel={detail.label}
      entityLabel={entity.label}
      doctypeName={entity.doctypeName}
      inheritedDefaults={inheritedDefaults}
    />
  );
}

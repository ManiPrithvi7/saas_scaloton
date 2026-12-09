import { notFound } from "next/navigation";
import { getAppSession } from "@/lib/auth";
import { getModuleConfig } from "@/lib/modules/module-config";
import { orgIdFromSession } from "@/lib/settings/org-context";
import { getSettingsModuleDetail } from "@/lib/settings/settings-tree";
import { ModuleDetail } from "@/components/settings/ModuleDetail";

type PageProps = { params: Promise<{ slug: string }> };

export default async function ModuleDetailPage({ params }: PageProps) {
  const { slug } = await params;
  const session = await getAppSession();
  if (!session) notFound();

  const detail = await getSettingsModuleDetail(session, slug);
  if (!detail) notFound();

  const moduleConfig = await getModuleConfig(
    orgIdFromSession(session) ?? "org_default",
    slug
  );

  return (
    <ModuleDetail
      module={{
        slug: detail.slug,
        label: detail.label,
        subtitle: detail.subtitle,
        icon: detail.icon,
        color: detail.color,
        order: detail.order,
        isVisible: detail.isVisible,
        isCustom: detail.isCustom,
      }}
      entities={detail.entities}
      hasConfig={Boolean(moduleConfig?.id)}
      customModule={
        detail.customModule
          ? {
              id: detail.customModule.id,
              name: detail.customModule.name,
              slug: detail.customModule.slug,
              description: detail.customModule.description,
              icon: detail.customModule.icon,
              color: detail.customModule.color,
              order: detail.customModule.order,
            }
          : null
      }
    />
  );
}

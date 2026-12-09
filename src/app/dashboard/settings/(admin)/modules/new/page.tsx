import { CustomModuleForm } from "@/components/admin/CustomModuleForm";
import { PageHeader } from "@/components/ui/PageHeader";
import { SectionCard } from "@/components/ui/SectionCard";

export default function NewModulePage() {
  return (
    <div className="space-y-6">
      <PageHeader
        title="Create Module"
        description="A module you create here starts as a draft. Add entities to it, then publish to make it part of ERPNext."
        breadcrumb={[
          { label: "Settings", href: "/dashboard/settings" },
          { label: "Modules", href: "/dashboard/settings/modules" },
          { label: "Create Module" },
        ]}
      />

      <SectionCard>
        <CustomModuleForm mode="create" />
      </SectionCard>
    </div>
  );
}

import Link from "next/link";
import { PageHeader } from "@/components/ui/PageHeader";
import { SectionCard } from "@/components/ui/SectionCard";

type Flow = {
  id: string;
  slug: string;
  name: string;
  description: string | null;
  driverDoctype: string;
  isActive: boolean;
  publishedAt: Date | null;
  _count: { stages: number; actions: number };
};

function statusOf(workflow: Flow): { text: string; className: string } {
  if (!workflow.isActive) return { text: "Off", className: "bg-[var(--surface-2)] text-[var(--text-secondary)]" };
  if (!workflow.publishedAt)
    return { text: "Draft", className: "bg-[var(--warning-bg)] text-[var(--warning)]" };
  return { text: "Live in ERP", className: "bg-[var(--success-bg)] text-[var(--success)]" };
}

export function WorkflowList({ workflows }: { workflows: Flow[] }) {
  return (
    <div className="space-y-6">
      <PageHeader
        title="Workflows"
        description="Chain your entities into stages, and decide who may move a record from one stage to the next."
        breadcrumb={[{ label: "Settings", href: "/dashboard/settings" }, { label: "Workflows" }]}
        actions={
          <Link href="/dashboard/settings/workflows/new" className="fo-btn fo-btn-primary text-sm">
            New workflow
          </Link>
        }
      />

      <SectionCard>
        {workflows.length === 0 ? (
          <p className="text-sm text-[var(--text-tertiary)]">
            No workflows yet. A workflow needs an entity whose records it moves — build one under Modules first, or
            pick an ERPNext one.
          </p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead className="text-[var(--text-secondary)]">
                <tr>
                  <th className="px-3 py-2 text-left font-medium">Workflow</th>
                  <th className="px-3 py-2 text-left font-medium">Moves records of</th>
                  <th className="px-3 py-2 text-left font-medium">Stages</th>
                  <th className="px-3 py-2 text-left font-medium">Status</th>
                </tr>
              </thead>
              <tbody>
                {workflows.map((workflow) => {
                  const status = statusOf(workflow);
                  return (
                    <tr key={workflow.id} className="border-t border-[var(--border)]">
                      <td className="px-3 py-2">
                        <Link
                          href={`/dashboard/settings/workflows/${encodeURIComponent(workflow.slug)}`}
                          className="font-medium text-[var(--text-primary)] hover:text-[var(--accent)] hover:underline"
                        >
                          {workflow.name}
                        </Link>
                        {workflow.description ? (
                          <p className="text-xs text-[var(--text-tertiary)]">{workflow.description}</p>
                        ) : null}
                      </td>
                      <td className="px-3 py-2 font-mono text-xs text-[var(--text-secondary)]">
                        {workflow.driverDoctype}
                      </td>
                      <td className="px-3 py-2 text-[var(--text-secondary)]">
                        {workflow._count.stages} · {workflow._count.actions} moves
                      </td>
                      <td className="px-3 py-2">
                        <span className={`inline-flex rounded-full px-2.5 py-0.5 text-xs font-medium ${status.className}`}>
                          {status.text}
                        </span>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </SectionCard>
    </div>
  );
}

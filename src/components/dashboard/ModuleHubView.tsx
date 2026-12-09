"use client";

import ModuleDashboard from "@/components/dashboard/ModuleDashboard";

type ModuleHubViewProps = {
  title: string;
  subtitle: string;
  chartTitle: string;
  apiEndpoint: string;
  dateField: string;
  amountField: string;
  kpi: {
    countLabel: string;
    totalLabel: string;
    averageLabel: string;
  };
  masters: Array<{ title: string; description: string; href?: string }>;
  moduleSlug: string;
};

export default function ModuleHubView(props: ModuleHubViewProps) {
  return <ModuleDashboard {...props} />;
}

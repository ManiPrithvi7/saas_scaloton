import { test, expect } from "@playwright/test";
import { applyModuleConfigToHubs } from "../src/lib/modules/module-config";

test.describe("module config", () => {
  test("applyModuleConfigToHubs merges label and filters hidden", () => {
    const hubs = [
      { slug: "sales", label: "Sales", order: 0 },
      { slug: "crm", label: "CRM", order: 1 },
    ];
    const configs = [
      {
        id: "1",
        orgId: "org_default",
        moduleSlug: "sales",
        label: "Revenue",
        subtitle: null,
        isVisible: true,
        order: 2,
        icon: null,
        color: null,
        defaultListFields: null,
        hiddenFormFields: null,
      },
      {
        id: "2",
        orgId: "org_default",
        moduleSlug: "crm",
        label: null,
        subtitle: null,
        isVisible: false,
        order: 0,
        icon: null,
        color: null,
        defaultListFields: null,
        hiddenFormFields: null,
      },
    ];

    const result = applyModuleConfigToHubs(hubs, configs);
    expect(result).toHaveLength(1);
    expect(result[0].slug).toBe("sales");
    expect(result[0].label).toBe("Revenue");
  });
});

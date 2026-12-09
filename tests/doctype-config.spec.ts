import { test, expect } from "@playwright/test";
import { resolveDoctypeUi } from "../src/lib/settings/resolve-doctype-ui";

test.describe("resolveDoctypeUi", () => {
  test("prefers DocTypeConfig over ModuleConfig", () => {
    const resolved = resolveDoctypeUi({
      doctypeConfig: {
        id: "1",
        orgId: "org1",
        doctypeName: "Customer",
        listFields: ["name", "territory"],
        hiddenFields: ["tax_id"],
        sectionOrder: null,
        defaultValues: { territory: "India" },
      },
      moduleConfig: {
        id: "2",
        orgId: "org1",
        moduleSlug: "crm",
        label: null,
        subtitle: null,
        isVisible: true,
        order: 0,
        icon: null,
        color: null,
        defaultListFields: ["customer_name"],
        hiddenFormFields: ["language"],
      },
    });

    expect(resolved.listFields).toEqual(["name", "territory"]);
    expect(resolved.hiddenFields).toEqual(["tax_id"]);
    expect(resolved.sectionOrder).toBeNull();
    expect(resolved.defaultValues).toEqual({ territory: "India" });
  });

  test("falls back to ModuleConfig then null", () => {
    const resolved = resolveDoctypeUi({
      doctypeConfig: null,
      moduleConfig: {
        id: "2",
        orgId: "org1",
        moduleSlug: "crm",
        label: null,
        subtitle: null,
        isVisible: true,
        order: 0,
        icon: null,
        color: null,
        defaultListFields: ["customer_name"],
        hiddenFormFields: ["language"],
      },
    });

    expect(resolved.listFields).toEqual(["customer_name"]);
    expect(resolved.hiddenFields).toEqual(["language"]);
  });
});

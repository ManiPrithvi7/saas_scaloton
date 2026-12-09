import type { NextRequest } from "next/server";
import { NextResponse } from "next/server";
import { isPostgresStoreEnabled } from "@/lib/users/db";
import { getServiceERPNextClient } from "@/lib/erpnext/client";
import { syncCustomDocType, validateFieldSchemaForPublish } from "@/lib/erpnext/doctype-sync";
import { requirePlatformAdminResponse } from "@/lib/auth/require-platform-admin";
import { invalidatePermissionsForDoctypes } from "@/lib/auth/permissions";
import { getOrganizationById } from "@/lib/organizations/org";
import {
  getCustomModule,
  updateCustomDocType,
  updateCustomModule,
} from "@/lib/modules/custom-modules";
import { orgIdFromSessionOrDefault, requireSession } from "@/lib/modules/api-auth";
import { orgIdFromSession } from "@/lib/settings/org-context";
import { invalidateCache } from "@/lib/erpnext/cache";
import type { DocTypeSyncResult } from "@/lib/erpnext/doctype-sync";

type RouteParams = { params: Promise<{ id: string }> };

type DocResult = {
  id: string;
  name: string;
  ok: boolean;
  status: DocTypeSyncResult["status"];
  erpnextDoctype?: string;
  error?: string;
  adds: string[];
  renames: { from: string; to: string }[];
  removes: string[];
  retypes: { fieldname: string; from: string; to: string }[];
  children: DocTypeSyncResult["children"];
  rowsCopied: number;
  rowsFailed: number;
};

/** Frappe's meta cache can lag a child DocType created moments earlier in the same publish. */
function isStaleChildTableError(error: string): boolean {
  return /options must be a valid doctype/i.test(error);
}

export async function POST(request: NextRequest, { params }: RouteParams) {
  const session = await requireSession(request);
  if (session instanceof NextResponse) return session;

  const orgId = orgIdFromSession(session) ?? orgIdFromSessionOrDefault(session);

  // Publishing is a platform operation. The tenant scope below is still verified
  // by loading the module through orgId; a tenant admin can build drafts but cannot
  // publish them.
  const forbidden = requirePlatformAdminResponse(
    session,
    "Platform Admin required to publish custom DocTypes"
  );
  if (forbidden) return forbidden;

  if (!isPostgresStoreEnabled()) {
    return NextResponse.json({ error: "DATABASE_URL required" }, { status: 503 });
  }

  const org = await getOrganizationById(orgId);
  if (!org) {
    return NextResponse.json({ error: "Organization not found" }, { status: 404 });
  }

  const { id } = await params;
  const customModule = await getCustomModule(id, orgId);
  if (!customModule) return NextResponse.json({ error: "Not found" }, { status: 404 });

  // The schema write runs as the sole System Manager service identity. The caller
  // has already been authorized as Platform Admin and scoped to this org/module.
  const client = getServiceERPNextClient();
  const results: DocResult[] = [];

  for (const dt of customModule.doctypes.filter((d) => d.isActive)) {
    const schemaErrors = validateFieldSchemaForPublish(dt.fieldSchema);
    if (schemaErrors.length > 0) {
      results.push({
        id: dt.id,
        name: dt.name,
        ok: false,
        status: "failed",
        error: schemaErrors.join(" "),
        adds: [],
        renames: [],
        removes: [],
        retypes: [],
        children: [],
        rowsCopied: 0,
        rowsFailed: 0,
      });
      continue;
    }

    let result = await syncCustomDocType(client, customModule, dt, org.slug);
    if (result.status === "failed" && isStaleChildTableError(result.error ?? "")) {
      result = await syncCustomDocType(client, customModule, dt, org.slug);
    }

    // Pins land even on a failed run: an unpinned child DocType is re-derived next time and the
    // one just created is left orphaned with its rows unreachable.
    await updateCustomDocType(dt.id, customModule.id, {
      fieldSchema: result.schema,
      ...(result.status === "failed"
        ? {}
        : {
            erpnextDoctype: result.doctype,
            ...(result.status === "published" ? { publishedAt: new Date() } : {}),
          }),
    });

    invalidatePermissionsForDoctypes([
      result.doctype,
      ...result.children.map((c) => c.childDoctype),
    ]);

    results.push({
      id: dt.id,
      name: dt.name,
      ok: result.status !== "failed",
      status: result.status,
      erpnextDoctype: result.status === "failed" ? dt.erpnextDoctype ?? undefined : result.doctype,
      error: result.error,
      adds: result.adds,
      renames: result.renames,
      removes: result.removes,
      retypes: result.retypes,
      children: result.children,
      rowsCopied: result.rowsCopied,
      rowsFailed: result.rowsFailed,
    });
  }

  const anySuccess = results.some((r) => r.ok);
  const anyFailure = results.some((r) => !r.ok);
  if (anySuccess) {
    await updateCustomModule(customModule.id, orgId, { publishedAt: new Date() });
    invalidateCache("modules:");
  }

  return NextResponse.json(
    {
      moduleId: customModule.id,
      published: anySuccess,
      results,
      ...(anyFailure
        ? { error: results.filter((r) => !r.ok).map((r) => `${r.name}: ${r.error}`).join(" | ") }
        : {}),
    },
    { status: anyFailure ? 422 : 200 }
  );
}

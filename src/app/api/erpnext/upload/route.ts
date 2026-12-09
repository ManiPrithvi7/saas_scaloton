import { NextRequest, NextResponse } from "next/server";
import axios from "axios";
import { requireAuth } from "@/lib/erpnext/api-handler";
import { getCredentialsOrThrow, getERPNextClientForSession } from "@/lib/erpnext/client-factory";
import { guardDoctypeAndNameForSession } from "@/lib/erpnext/guard-doctype";
import { validateNameParam } from "@/lib/erpnext/validate-params";

const baseURL = process.env.ERNEXT_URL ?? "";
const siteName = process.env.ERNEXT_SITE_NAME ?? "frontend";

/**
 * POST /api/erpnext/upload (multipart/form-data)
 * Fields: file (required), doctype, docname
 */
export async function POST(request: NextRequest) {
  const session = await requireAuth(request);
  if (!session) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  let formData: FormData;
  try {
    formData = await request.formData();
  } catch {
    return NextResponse.json({ error: "Expected multipart form data" }, { status: 400 });
  }

  const file = formData.get("file");
  const doctypeRaw = formData.get("doctype");
  const docnameRaw = formData.get("docname");

  if (!(file instanceof File)) {
    return NextResponse.json({ error: "Missing file" }, { status: 400 });
  }
  if (typeof doctypeRaw !== "string" || typeof docnameRaw !== "string") {
    return NextResponse.json({ error: "Missing doctype or docname" }, { status: 400 });
  }

  const guarded = await guardDoctypeAndNameForSession(doctypeRaw, docnameRaw, session);
  if (guarded instanceof NextResponse) return guarded;
  const docnameCheck = validateNameParam(docnameRaw);
  if (!docnameCheck.ok) return NextResponse.json({ error: docnameCheck.error }, { status: docnameCheck.status });

  try {
    const client = await getERPNextClientForSession(session);
    const allowed = await client.hasPermission(guarded.doctype, docnameCheck.name, "write");
    if (!allowed) {
      return NextResponse.json({ error: "Permission denied" }, { status: 403 });
    }

    const credentials = await getCredentialsOrThrow(session.user?.id ?? "anonymous");

    const buf = Buffer.from(await file.arrayBuffer());
    const blob = new Blob([buf], { type: file.type || "application/octet-stream" });
    const outgoing = new FormData();
    outgoing.append("file", blob, file.name);
    outgoing.append("doctype", guarded.doctype);
    outgoing.append("docname", docnameCheck.name);
    outgoing.append("is_private", "1");

    const { data } = await axios.post<{ message?: unknown }>(
      `${baseURL.replace(/\/$/, "")}/api/method/upload_file`,
      outgoing,
      {
        auth: { username: credentials.apiKey, password: credentials.apiSecret },
        headers: { "X-Frappe-Site-Name": siteName },
        maxBodyLength: 10 * 1024 * 1024,
        maxContentLength: 10 * 1024 * 1024,
      }
    );
    return NextResponse.json({ ok: true, message: data?.message ?? data });
  } catch (err: unknown) {
    if (axios.isAxiosError(err)) {
      const status = err.response?.status ?? 502;
      const body = err.response?.data;
      const message =
        typeof body?.message === "string"
          ? body.message
          : typeof body?.exc === "string"
            ? body.exc
            : err.message ?? "Upload failed";
      return NextResponse.json({ error: message }, { status: status >= 400 ? status : 502 });
    }
    return NextResponse.json({ error: "Upload failed" }, { status: 502 });
  }
}

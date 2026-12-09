import path from "node:path";
import axios from "axios";
import { NextRequest, NextResponse } from "next/server";
import { requireAuth } from "@/lib/erpnext/api-handler";
import { getCredentialsOrThrow, getERPNextClientForSession } from "@/lib/erpnext/client-factory";
import { guardDoctypeAndNameForSession } from "@/lib/erpnext/guard-doctype";

const baseURL = process.env.ERNEXT_URL ?? "";
const siteName = process.env.ERNEXT_SITE_NAME ?? "frontend";
const MAX_FILE_BYTES = 10 * 1024 * 1024;

const ALLOWED_PREFIXES = ["/files/", "/private/files/"];

function resolveFileUrl(rawPath: string): string {
  const trimmed = rawPath.trim();
  if (!trimmed) throw new Error("Missing file path");

  if (/^https?:\/\//i.test(trimmed)) {
    const incoming = new URL(trimmed);
    const erp = new URL(baseURL);
    if (incoming.origin !== erp.origin) {
      throw new Error("File URL origin is not allowed");
    }
    const pathname = incoming.pathname;
    if (!ALLOWED_PREFIXES.some((p) => pathname.startsWith(p))) {
      throw new Error("File path prefix not allowed");
    }
    return incoming.toString();
  }

  if (!trimmed.startsWith("/")) throw new Error("Invalid file path");
  if (!ALLOWED_PREFIXES.some((p) => trimmed.startsWith(p))) {
    throw new Error("File path prefix not allowed");
  }

  return `${baseURL.replace(/\/$/, "")}${trimmed}`;
}

export async function GET(request: NextRequest) {
  const session = await requireAuth(request);
  if (!session) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const rawPath = request.nextUrl.searchParams.get("path");
  const doctype = request.nextUrl.searchParams.get("doctype");
  const docname = request.nextUrl.searchParams.get("docname");

  if (!rawPath) {
    return NextResponse.json({ error: "Missing path" }, { status: 400 });
  }

  const guarded = await guardDoctypeAndNameForSession(doctype, docname, session);
  if (guarded instanceof NextResponse) return guarded;

  let fileUrl: string;
  try {
    fileUrl = resolveFileUrl(rawPath);
  } catch (error) {
    return NextResponse.json(
      { error: error instanceof Error ? error.message : "Invalid file path" },
      { status: 400 }
    );
  }

  try {
    const client = await getERPNextClientForSession(session);
    const allowed = await client.hasPermission(guarded.doctype, guarded.name, "read");
    if (!allowed) {
      return NextResponse.json({ error: "Permission denied" }, { status: 403 });
    }

    const credentials = await getCredentialsOrThrow(session.user?.id ?? "anonymous");

    const response = await axios.get<ArrayBuffer>(fileUrl, {
      auth: { username: credentials.apiKey, password: credentials.apiSecret },
      headers: { "X-Frappe-Site-Name": siteName },
      responseType: "arraybuffer",
      maxContentLength: MAX_FILE_BYTES,
      validateStatus: () => true,
    });

    if (response.status >= 400) {
      const message =
        typeof response.data === "string"
          ? response.data
          : `ERPNext file request failed (${response.status})`;
      return NextResponse.json({ error: message }, { status: response.status });
    }

    const filename = path.basename(new URL(fileUrl).pathname) || "file";

    return new NextResponse(response.data, {
      status: 200,
      headers: {
        "Content-Type": response.headers["content-type"] ?? "application/octet-stream",
        "Content-Disposition": `inline; filename="${filename}"`,
        "Cache-Control": "private, no-store",
      },
    });
  } catch (error) {
    if (axios.isAxiosError(error)) {
      return NextResponse.json({ error: error.message ?? "File proxy failed" }, { status: 502 });
    }
    return NextResponse.json({ error: "File proxy failed" }, { status: 502 });
  }
}

import { NextResponse } from "next/server";
import { isErpnextAvailable } from "@/lib/erpnext/client-factory";

/**
 * GET /api/health/erpnext
 *
 * Credential-free reachability ping. This route is unauthenticated, so it must
 * not act as a privileged identity: it used to list `User` records with the
 * service key and echo the raw ERP error back, which turned a health check into
 * an enumeration and information-disclosure primitive. Only `ok` is answered.
 */
export async function GET() {
  const ok = await isErpnextAvailable();
  return NextResponse.json(ok ? { ok: true } : { ok: false, error: "ERPNext unreachable" });
}

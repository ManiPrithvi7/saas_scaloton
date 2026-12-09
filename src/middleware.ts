import { getToken } from "next-auth/jwt";
import { NextResponse, type NextRequest } from "next/server";
import { AUTHZ_COOKIE, authzCookieOptions } from "@/lib/auth/authz-cookie";
import { checkErpnextRateLimitsAsync, setRateLimiter } from "@/lib/rate-limit";
import { createUpstashRateLimiterFromEnv } from "@/lib/rate-limit-redis";

const upstash = createUpstashRateLimiterFromEnv();
if (upstash) setRateLimiter(upstash);

export async function middleware(request: NextRequest) {
  const isErpApi = request.nextUrl.pathname.startsWith("/api/erpnext");
  const token = await getToken({ req: request, secret: process.env.NEXTAUTH_SECRET });

  if (isErpApi) {
    const userId = typeof token?.id === "string" ? token.id : undefined;
    const ip =
      request.headers.get("x-forwarded-for")?.split(",")[0]?.trim() ??
      request.headers.get("x-real-ip") ??
      "unknown";

    const result = await checkErpnextRateLimitsAsync({ userId, ip });
    if (!result.allowed) {
      return NextResponse.json(
        { error: "Too many requests" },
        {
          status: 429,
          headers: { "Retry-After": String(result.retryAfterSec) },
        }
      );
    }
  } else if (!token) {
    // Pages only. An API route must answer 401 instead — a 302 to an HTML sign-in
    // page breaks every fetch consumer, and erpFetch already handles the 401.
    const url = new URL("/", request.url);
    url.searchParams.set("callbackUrl", request.nextUrl.pathname);
    return NextResponse.redirect(url);
  }

  const response = NextResponse.next();

  // Middleware is the only place that sees both page renders and API calls, so it
  // re-issues the handle whenever it is missing: a 30-day NextAuth JWT outlives a
  // session cookie, and a snapshot rebuilt server-side needs something to point at.
  // A missing cookie is not "signed out" — only the absence of `token` above is.
  if (token && !request.cookies.get(AUTHZ_COOKIE)?.value) {
    response.cookies.set(AUTHZ_COOKIE, crypto.randomUUID(), authzCookieOptions());
  }

  return response;
}

export const config = {
  matcher: ["/api/erpnext/:path*", "/dashboard/:path*"],
};

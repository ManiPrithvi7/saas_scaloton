/**
 * The authz handle, kept free of imports so `src/middleware.ts` can read it.
 * Importing it from session-snapshot instead would drag Prisma into the
 * middleware bundle.
 */
export const AUTHZ_COOKIE = "flowos_authz";

export function authzCookieOptions() {
  return {
    httpOnly: true,
    secure: process.env.NODE_ENV === "production",
    sameSite: "lax" as const,
    path: "/",
    // No maxAge/expires on purpose: the browser drops it at shutdown, which is
    // the lifetime that was asked for. A tab close does not, with session restore on.
  };
}

export function readAuthzSid(request: {
  cookies: { get(name: string): { value: string } | undefined };
}): string | null {
  return request.cookies.get(AUTHZ_COOKIE)?.value ?? null;
}

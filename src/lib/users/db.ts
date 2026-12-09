import { PrismaClient } from "@prisma/client";
import { PrismaNeon } from "@prisma/adapter-neon";
import { installDnsFallback } from "./dns-fallback";

// Some resolvers answer EAI_AGAIN for *.neon.tech while the host itself is reachable.
// instrumentation.ts installs this too, but a server that skips that hook then fails
// every query with an undici ErrorEvent that says nothing about DNS, so the module
// that opens the socket guarantees the fallback at its own import time.
installDnsFallback();

const globalForPrisma = globalThis as unknown as {
  prisma?: ReturnType<typeof createPrismaClient>;
  databaseUrl?: string;
};

// The Neon dashboard appends channel_binding=require, which the serverless
// driver rejects with "Connection terminated due to connection timeout".
function databaseUrl(): string | undefined {
  const raw = process.env.DATABASE_URL?.trim();
  if (!raw) return undefined;
  const [base, query] = raw.split("?");
  if (!query) return base;
  const params = query
    .split("&")
    .filter((param) => param && !param.startsWith("channel_binding="));
  return params.length ? `${base}?${params.join("&")}` : base;
}

function errorDetail(cause: unknown): string {
  const event = cause as { error?: unknown; message?: unknown } | null;
  const inner = event?.error;
  if (inner instanceof Error && inner.message) return inner.message;
  if (typeof inner === "string" && inner) return inner;
  if (cause instanceof Error && cause.message) return cause.message;
  if (typeof event?.message === "string" && event.message) return event.message;
  return "the database host could not be reached";
}

/** undici reports failed WebSockets as ErrorEvent, which Prisma logs as "undefined". */
function describeDbError(cause: unknown): Error {
  if (cause instanceof Error && cause.message.trim()) return cause;
  return new Error(
    `Database is unreachable: ${errorDetail(cause)} (check DNS/network access for the host in DATABASE_URL)`,
    { cause }
  );
}

function logDbError(context: string, cause: unknown): void {
  const message = cause instanceof Error ? cause.message : String(cause);
  console.warn(`[db] ${context} failed: ${message}`);
}

function createPrismaClient() {
  const adapter = new PrismaNeon(
    {
      connectionString: databaseUrl(),
      max: 10,
      idleTimeoutMillis: 30_000,
      connectionTimeoutMillis: 15_000,
    },
    {
      onPoolError: (err) => logDbError("neon pool", describeDbError(err)),
      onConnectionError: (err) => logDbError("neon connection", describeDbError(err)),
    }
  );

  const base = new PrismaClient({
    adapter,
    // Query failures are surfaced by the extension below; Prisma's own logger
    // prints "prisma:error undefined" for ErrorEvent rejections.
    log: process.env.NODE_ENV === "development" ? ["warn"] : [],
  });

  return base.$extends({
    query: {
      async $allOperations({ model, operation, args, query }) {
        try {
          return await query(args);
        } catch (err) {
          const error = describeDbError(err);
          logDbError(`${model ?? "raw"}.${operation}`, error);
          throw error;
        }
      },
    },
  });
}

// Next dev re-evaluates modules after env reloads; drop a client cached before
// DATABASE_URL was available instead of reusing it with the old connection string.
const activeDatabaseUrl = databaseUrl();
if (globalForPrisma.databaseUrl !== activeDatabaseUrl) {
  globalForPrisma.prisma?.$disconnect().catch(() => {});
  globalForPrisma.prisma = undefined;
  globalForPrisma.databaseUrl = activeDatabaseUrl;
}

export const prisma = globalForPrisma.prisma ?? createPrismaClient();

if (process.env.NODE_ENV !== "production") {
  globalForPrisma.prisma = prisma;
}

export function isPostgresStoreEnabled(): boolean {
  return Boolean(process.env.DATABASE_URL?.trim());
}

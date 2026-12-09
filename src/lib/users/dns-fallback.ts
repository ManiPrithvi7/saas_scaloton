import dns from "node:dns";

/**
 * Some networks (carrier-grade NAT resolvers) refuse public DNS names such as
 * *.aws.neon.tech even though the hosts are reachable. Install a lookup that
 * only falls back to public resolvers when the OS resolver fails, so normal
 * environments are unaffected.
 */

const INSTALL_FLAG = "__dnsFallbackInstalled";
const CACHE_TTL_MS = 60_000;

type LookupAddress = { address: string; family: number };

const cache = new Map<string, { at: number; addrs: string[] }>();
let resolver: dns.promises.Resolver | null = null;

function getResolver(): dns.promises.Resolver {
  if (!resolver) {
    resolver = new dns.promises.Resolver();
    const servers = (process.env.DNS_FALLBACK_SERVERS ?? "1.1.1.1,8.8.8.8")
      .split(",")
      .map((s) => s.trim())
      .filter(Boolean);
    resolver.setServers(servers);
  }
  return resolver;
}

async function resolveViaFallback(hostname: string, family: number): Promise<string[]> {
  const key = `${hostname}|${family}`;
  const hit = cache.get(key);
  if (hit && Date.now() - hit.at < CACHE_TTL_MS) return hit.addrs;
  try {
    const addrs =
      family === 6
        ? await getResolver().resolve6(hostname)
        : await getResolver().resolve4(hostname);
    if (addrs.length) cache.set(key, { at: Date.now(), addrs });
    return addrs;
  } catch {
    return [];
  }
}

type LookupCallback = (
  err: NodeJS.ErrnoException | null,
  address?: string | LookupAddress[],
  family?: number
) => void;
type LookupFn = (hostname: string, options: dns.LookupOptions, callback: LookupCallback) => void;

export function installDnsFallback(): void {
  const flags = dns as unknown as Record<string, boolean | undefined>;
  if (flags[INSTALL_FLAG]) return;
  flags[INSTALL_FLAG] = true;

  const orig = dns.lookup as unknown as LookupFn;
  dns.lookup = function dnsLookupWithFallback(
    hostname: string,
    options: dns.LookupOptions | number,
    callback: (err: NodeJS.ErrnoException | null, ...rest: unknown[]) => void
  ) {
    const opts: dns.LookupOptions = typeof options === "number" ? { family: options } : options ?? {};
    orig(hostname, opts, (err, address, family) => {
      if (!err) {
        callback(null, address, family);
        return;
      }
      void resolveViaFallback(hostname, opts.family === 6 ? 6 : 4).then((addrs) => {
        if (!addrs.length) {
          callback(err);
          return;
        }
        if (opts.all) {
          callback(null, addrs.map((a): LookupAddress => ({ address: a, family: 4 })));
          return;
        }
        callback(null, addrs[0], 4);
      });
    });
  } as unknown as typeof dns.lookup;
}

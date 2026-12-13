// Cross-site socket guard. Browsers don't apply CORS to WebSockets, so a page on
// another site could otherwise open a socket to the party and join as the TV or
// the admin screen. A browser always sends Origin; it must name this host.
// Clients without an Origin header (scripts, tests, the CLI smoke) aren't
// browsers on someone else's page, so they are let through.
import type { IncomingMessage } from "node:http";

function first(value: string | string[] | undefined): string | undefined {
  return Array.isArray(value) ? value[0] : value?.split(",")[0]?.trim();
}

function originHost(origin: string): string | null {
  try {
    return new URL(origin).host.toLowerCase();
  } catch {
    return null;
  }
}

/**
 * True when the request has no Origin, or its Origin's host matches the Host
 * header (or X-Forwarded-Host, for a reverse proxy that rewrites Host).
 */
export function sameOrigin(req: IncomingMessage): boolean {
  const origin = req.headers.origin;
  if (origin === undefined) return true;
  const host = originHost(origin);
  if (host === null) return false;
  const allowed = [req.headers.host, first(req.headers["x-forwarded-host"])];
  return allowed.some(h => h !== undefined && h.toLowerCase() === host);
}

/** Socket.IO's allowRequest hook. */
export function allowSameOrigin(
  req: IncomingMessage,
  callback: (err: string | null, success: boolean) => void
): void {
  const ok = sameOrigin(req);
  callback(ok ? null : "cross-origin socket refused", ok);
}

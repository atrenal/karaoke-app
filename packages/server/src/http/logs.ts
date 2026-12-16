// /api/logs: GET gives the host the server's recent log lines for the "Copy logs"
// report; POST lets any screen (TV, phone, host page) report one of its own errors,
// so a TV's crash shows up in the report the host copies from their phone.
import type { IncomingMessage, ServerResponse } from "node:http";
import {
  CATALOG_SEARCH,
  ClientLogSchema,
  ERROR_CODES,
  LOG_REPORT,
} from "@karaoke/shared";
import type { LogBook } from "../diagnostics/log-book.ts";

export type LogRoutes = {
  book: LogBook;
  /** True for a live host token. */
  isHost(token: string | null): boolean;
  now?: () => number;
};

/** Far more than one ClientLog; anything bigger is refused unread. */
const BODY_MAX = 8 * 1024;
const MINUTE_MS = 60_000;

function send(res: ServerResponse, status: number, body?: unknown): void {
  if (body === undefined) {
    res.writeHead(status, { "cache-control": "no-store" }).end();
    return;
  }
  res.writeHead(status, {
    "content-type": "application/json; charset=utf-8",
    "cache-control": "no-store",
  });
  res.end(JSON.stringify(body));
}

/** Per address: how many reports it sent in the current minute. */
const counts = new Map<string, { since: number; count: number }>();

/** Exported for tests. */
export function allowReport(address: string, now: number): boolean {
  const seen = counts.get(address);
  if (!seen || now - seen.since >= MINUTE_MS) {
    if (counts.size > 1000) counts.clear();
    counts.set(address, { since: now, count: 1 });
    return true;
  }
  seen.count += 1;
  return seen.count <= LOG_REPORT.postsPerMinute;
}

function readBody(req: IncomingMessage): Promise<string | null> {
  return new Promise(resolve => {
    let size = 0;
    const chunks: Buffer[] = [];
    req.on("data", (chunk: Buffer) => {
      size += chunk.length;
      if (size > BODY_MAX) {
        resolve(null);
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on("end", () => resolve(Buffer.concat(chunks).toString("utf8")));
    req.on("error", () => resolve(null));
  });
}

function parse(text: string | null) {
  if (text === null) return null;
  try {
    const parsed = ClientLogSchema.safeParse(JSON.parse(text));
    return parsed.success ? parsed.data : null;
  } catch {
    return null;
  }
}

async function acceptReport(
  req: IncomingMessage,
  res: ServerResponse,
  routes: LogRoutes
): Promise<void> {
  const now = (routes.now ?? Date.now)();
  if (!allowReport(req.socket.remoteAddress ?? "unknown", now)) {
    send(res, 429, { code: ERROR_CODES.RATE_LIMITED, message: "Slow down" });
    return;
  }
  const report = parse(await readBody(req));
  if (!report) {
    send(res, 400, {
      code: ERROR_CODES.INVALID_PAYLOAD,
      message: "A log report needs screen, level and message",
    });
    return;
  }
  routes.book.record(report.level, report.screen, report.message);
  send(res, 204);
}

/** Answers /api/logs (GET for hosts, POST for any screen). */
export function handleLogs(
  req: IncomingMessage,
  res: ServerResponse,
  routes: LogRoutes
): void {
  if (req.method === "POST") {
    void acceptReport(req, res, routes);
    return;
  }
  const value = req.headers[CATALOG_SEARCH.tokenHeader];
  const token = (Array.isArray(value) ? value[0] : value) || null;
  if (!routes.isHost(token)) {
    send(res, 403, {
      code: ERROR_CODES.NOT_HOST,
      message: "Only the host can read the logs",
    });
    return;
  }
  send(res, 200, routes.book.report());
}

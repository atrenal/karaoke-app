// /api/logs: GET gives the host the server's recent log lines for the "Copy logs"
// report; POST lets a screen of this party (TV, phone, host page) report one of
// its own errors, so a TV's crash shows up in the report the host copies.
import type { IncomingMessage, ServerResponse } from "node:http";
import {
  CATALOG_SEARCH,
  ClientLogSchema,
  ERROR_CODES,
  LOG_REPORT,
  type ClientLog,
} from "@karaoke/shared";
import type { LogBook } from "../diagnostics/log-book.ts";
import { sameOrigin } from "../net/origin.ts";

export type LogRoutes = {
  book: LogBook;
  /** True for a live host token. */
  isHost(token: string | null): boolean;
  now?: () => number;
};

/** Far more than one ClientLog; anything bigger is refused unread. */
const BODY_MAX = 8 * 1024;
const BODY_TIMEOUT_MS = 5_000;
const MINUTE_MS = 60_000;

function send(res: ServerResponse, status: number, body?: unknown): void {
  if (res.headersSent || res.destroyed) return;
  const headers: Record<string, string> = { "cache-control": "no-store" };
  if (body === undefined) {
    res.writeHead(status, headers).end();
    return;
  }
  headers["content-type"] = "application/json; charset=utf-8";
  res.writeHead(status, headers).end(JSON.stringify(body));
}

const refuse = (
  res: ServerResponse,
  status: number,
  code: string,
  message: string
) => send(res, status, { code, message });

type Window = { since: number; count: number };
/** Per address, and for everyone together: reports in the current minute. */
const perAddress = new Map<string, Window>();
const everyone: Window = { since: 0, count: 0 };

function within(window: Window, now: number, limit: number): boolean {
  if (now - window.since >= MINUTE_MS) {
    window.since = now;
    window.count = 0;
  }
  window.count += 1;
  return window.count <= limit;
}

/** Exported for tests: forget every count. */
export function resetReportLimits(): void {
  perAddress.clear();
  everyone.since = 0;
  everyone.count = 0;
}

/** Exported for tests. */
export function allowReport(address: string, now: number): boolean {
  if (!perAddress.has(address)) {
    if (perAddress.size > 1000) perAddress.clear();
    perAddress.set(address, { since: now, count: 0 });
  }
  return (
    within(perAddress.get(address)!, now, LOG_REPORT.postsPerMinute) &&
    within(everyone, now, LOG_REPORT.postsPerMinuteTotal)
  );
}

type Body = { text: string } | "too-big" | "failed";

function readBody(req: IncomingMessage): Promise<Body> {
  return new Promise(resolve => {
    let size = 0;
    const chunks: Buffer[] = [];
    const done = (body: Body) => {
      clearTimeout(timer);
      req.removeAllListeners("data");
      resolve(body);
    };
    const timer = setTimeout(() => done("failed"), BODY_TIMEOUT_MS);
    req.on("data", (chunk: Buffer) => {
      size += chunk.length;
      if (size > BODY_MAX) done("too-big");
      else chunks.push(chunk);
    });
    req.on("end", () => done({ text: Buffer.concat(chunks).toString("utf8") }));
    req.on("aborted", () => done("failed"));
    req.on("error", () => done("failed"));
  });
}

function parse(text: string): ClientLog | null {
  try {
    const parsed = ClientLogSchema.safeParse(JSON.parse(text));
    return parsed.success ? parsed.data : null;
  } catch {
    return null;
  }
}

function isJson(req: IncomingMessage): boolean {
  const type = req.headers["content-type"] ?? "";
  return type.split(";")[0].trim().toLowerCase() === "application/json";
}

/** Why a report is refused before its body is read, or null to read it. */
function gate(
  req: IncomingMessage,
  routes: LogRoutes
): [number, string, string] | null {
  // A page on another site can POST here without CORS; the browser names it in Origin.
  if (!sameOrigin(req)) {
    return [
      403,
      ERROR_CODES.INVALID_PAYLOAD,
      "Reports come from this party's pages",
    ];
  }
  // A cross-site "simple" request can't send application/json without a preflight.
  if (!isJson(req)) {
    return [415, ERROR_CODES.INVALID_PAYLOAD, "Reports are application/json"];
  }
  const now = (routes.now ?? Date.now)();
  if (!allowReport(req.socket.remoteAddress ?? "unknown", now)) {
    return [429, ERROR_CODES.RATE_LIMITED, "Slow down"];
  }
  return null;
}

async function acceptReport(
  req: IncomingMessage,
  res: ServerResponse,
  routes: LogRoutes
): Promise<void> {
  const refused = gate(req, routes);
  if (refused) {
    res.setHeader("connection", "close");
    refuse(res, ...refused);
    req.resume();
    return;
  }
  const body = await readBody(req);
  if (body === "failed") {
    req.destroy();
    return;
  }
  if (body === "too-big") {
    // Answer, then drop the connection rather than read the rest.
    res.setHeader("connection", "close");
    res.on("finish", () => req.destroy());
    refuse(res, 413, ERROR_CODES.INVALID_PAYLOAD, "Report too large");
    return;
  }
  const report = parse(body.text);
  if (!report) {
    refuse(
      res,
      400,
      ERROR_CODES.INVALID_PAYLOAD,
      "A log report needs screen, level and message"
    );
    return;
  }
  routes.book.recordReport(report.level, report.screen, report.message);
  send(res, 204);
}

function readLogs(
  req: IncomingMessage,
  res: ServerResponse,
  routes: LogRoutes
) {
  const value = req.headers[CATALOG_SEARCH.tokenHeader];
  const token = (Array.isArray(value) ? value[0] : value) || null;
  if (!routes.isHost(token)) {
    refuse(res, 403, ERROR_CODES.NOT_HOST, "Only the host can read the logs");
    return;
  }
  send(res, 200, routes.book.report());
}

/** Answers /api/logs: GET for hosts, POST for this party's screens. */
export function handleLogs(
  req: IncomingMessage,
  res: ServerResponse,
  routes: LogRoutes
): void {
  switch (req.method) {
    case "POST":
      void acceptReport(req, res, routes);
      return;
    case "GET":
      readLogs(req, res, routes);
      return;
    default:
      res.setHeader("allow", "GET, POST");
      refuse(res, 405, ERROR_CODES.INVALID_PAYLOAD, "Use GET or POST");
  }
}

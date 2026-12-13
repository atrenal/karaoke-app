// The few HTTP routes the party server answers itself, ahead of Next.js: a health
// check and catalog search. Everything else falls through to Next.
import type { IncomingMessage, ServerResponse } from "node:http";
import {
  CONTRACT_VERSION,
  CatalogSearchQuerySchema,
  ERROR_CODES,
  type CatalogSearchResult,
  type Track,
} from "@karaoke/shared";
import { readBuildInfo } from "../build-info.ts";

const BUILD = readBuildInfo();

export type CatalogSearch = (query: string, limit: number) => Track[];

function sendJson(res: ServerResponse, status: number, body: unknown): void {
  res.writeHead(status, {
    "content-type": "application/json; charset=utf-8",
    "cache-control": "no-store",
  });
  res.end(JSON.stringify(body));
}

function catalogSearch(url: URL, res: ServerResponse, search: CatalogSearch) {
  const parsed = CatalogSearchQuerySchema.safeParse(
    Object.fromEntries(url.searchParams)
  );
  if (!parsed.success) {
    sendJson(res, 400, {
      code: ERROR_CODES.INVALID_PAYLOAD,
      message: "Search needs q (up to 100 characters) and limit (1–200)",
    });
    return;
  }
  const { q, limit } = parsed.data;
  const body: CatalogSearchResult = { query: q, tracks: search(q, limit) };
  sendJson(res, 200, body);
}

/** Answers the request and returns true, or returns false to let Next handle it. */
export function handlePartyRoute(
  req: IncomingMessage,
  res: ServerResponse,
  search: CatalogSearch,
  healthy: () => boolean = () => true
): boolean {
  const url = new URL(req.url ?? "/", "http://localhost");
  if (req.method !== "GET" && req.method !== "HEAD") return false;
  switch (url.pathname) {
    case "/healthz": {
      // Healthy means the database answers, not just that the process is up.
      const ok = healthy();
      sendJson(res, ok ? 200 : 503, {
        ok,
        contractVersion: CONTRACT_VERSION,
        ...BUILD,
      });
      return true;
    }
    case "/api/catalog/search":
      catalogSearch(url, res, search);
      return true;
    default:
      return false;
  }
}

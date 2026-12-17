// The few HTTP routes the party server answers itself, ahead of Next.js: a health
// check and catalog search. Everything else falls through to Next.
import type { IncomingMessage, ServerResponse } from "node:http";
import {
  CATALOG_SEARCH,
  CONTRACT_VERSION,
  CatalogSearchQuerySchema,
  ERROR_CODES,
  JOIN_ADDRESS_PATH,
  LOG_REPORT,
  PARTY_RULES,
  SONG_CATALOG,
  SongListQuerySchema,
  type CatalogSearchResult,
  type SongListQuery,
  type HistoryPage,
  type JoinAddress,
  type Track,
} from "@karaoke/shared";
import { z } from "zod";
import { readBuildInfo } from "../build-info.ts";
import { VIDEO_PREFIX, serveVideo } from "./media.ts";
import type { RemoteSearch } from "../catalog/remote-search.ts";
import { handleLogs, type LogRoutes } from "./logs.ts";

const BUILD = readBuildInfo();

export type CatalogSearch = (query: string, limit: number) => Track[];

function sendJson(res: ServerResponse, status: number, body: unknown): void {
  res.writeHead(status, {
    "content-type": "application/json; charset=utf-8",
    "cache-control": "no-store",
  });
  res.end(JSON.stringify(body));
}

/** Catalog routes: local search is open; YouTube goes through the guarded search. */
export type CatalogRoutes = {
  local: CatalogSearch;
  remote?: RemoteSearch;
  /** The path of a video the yt-dlp fallback fetched, or null. */
  videoPath?: (file: string) => string | null;
  /** GET /api/history pages (store/history.ts). */
  history?: (limit: number, before: number | null) => HistoryPage;
  /** GET /api/songs: the song catalog, rate limited (catalog/songlist-route.ts). */
  songs?: (
    query: SongListQuery,
    address: string
  ) => { status: number; body: unknown };
  /** GET /api/join-address, for the Host the TV page was opened with (join-address.ts). */
  joinAddress?: (host: string | null) => JoinAddress;
  /** GET/POST /api/logs (http/logs.ts). */
  logs?: LogRoutes;
};

function songs(
  url: URL,
  req: IncomingMessage,
  res: ServerResponse,
  read: NonNullable<CatalogRoutes["songs"]>
) {
  const parsed = SongListQuerySchema.safeParse(
    Object.fromEntries(url.searchParams)
  );
  if (!parsed.success) {
    sendJson(res, 400, {
      code: ERROR_CODES.INVALID_PAYLOAD,
      message: `Songs take q (up to ${SONG_CATALOG.queryMax} characters), lang, decade, limit (1–${SONG_CATALOG.limitMax}) and offset`,
    });
    return;
  }
  const reply = read(parsed.data, req.socket?.remoteAddress ?? "unknown");
  sendJson(res, reply.status, reply.body);
}

const HistoryQuerySchema = z.object({
  limit: z.coerce
    .number()
    .int()
    .min(1)
    .max(PARTY_RULES.historyPageMax)
    .default(PARTY_RULES.historyPageDefault),
  before: z.coerce.number().int().optional(),
});

function history(
  url: URL,
  res: ServerResponse,
  read: NonNullable<CatalogRoutes["history"]>
) {
  const parsed = HistoryQuerySchema.safeParse(
    Object.fromEntries(url.searchParams)
  );
  if (!parsed.success) {
    sendJson(res, 400, {
      code: ERROR_CODES.INVALID_PAYLOAD,
      message: `History takes limit (1–${PARTY_RULES.historyPageMax}) and before`,
    });
    return;
  }
  sendJson(res, 200, read(parsed.data.limit, parsed.data.before ?? null));
}

function header(req: IncomingMessage, name: string): string | null {
  const value = req.headers[name];
  return (Array.isArray(value) ? value[0] : value) || null;
}

function remoteSearch(
  req: IncomingMessage,
  res: ServerResponse,
  remote: RemoteSearch,
  query: { q: string; limit: number }
) {
  remote({
    query: query.q,
    limit: query.limit,
    token: header(req, CATALOG_SEARCH.tokenHeader),
    address: req.socket.remoteAddress ?? "unknown",
  })
    .then(reply => sendJson(res, reply.status, reply.body))
    .catch(error => {
      console.error("[party] YouTube search failed:", error);
      sendJson(res, 500, {
        code: ERROR_CODES.INTERNAL,
        message: "Search failed. Try again",
      });
    });
}

function catalogSearch(
  req: IncomingMessage,
  url: URL,
  res: ServerResponse,
  catalog: CatalogRoutes
) {
  const parsed = CatalogSearchQuerySchema.safeParse(
    Object.fromEntries(url.searchParams)
  );
  if (!parsed.success) {
    sendJson(res, 400, {
      code: ERROR_CODES.INVALID_PAYLOAD,
      message: `Search needs q (up to ${CATALOG_SEARCH.queryMax} characters) and limit (1–${CATALOG_SEARCH.limitMax})`,
    });
    return;
  }
  const { q, limit, source } = parsed.data;
  if (source === "youtube" && catalog.remote) {
    remoteSearch(req, res, catalog.remote, parsed.data);
    return;
  }
  const body: CatalogSearchResult = {
    query: q,
    tracks: catalog.local(q, limit),
  };
  sendJson(res, 200, body);
}

/** The page routes that need more than local search (history, join address). */
function pageRoute(
  pathname: string,
  url: URL,
  req: IncomingMessage,
  res: ServerResponse,
  routes: CatalogRoutes
): boolean {
  if (pathname === "/api/songs" && routes.songs) {
    songs(url, req, res, routes.songs);
    return true;
  }
  if (pathname === "/api/history" && routes.history) {
    history(url, res, routes.history);
    return true;
  }
  if (pathname === JOIN_ADDRESS_PATH && routes.joinAddress) {
    // A proxy chain sends "client-facing, next, …": the first is the page's host.
    const forwarded = header(req, "x-forwarded-host")?.split(",")[0].trim();
    const host = forwarded || header(req, "host");
    sendJson(res, 200, routes.joinAddress(host));
    return true;
  }
  return false;
}

/** Answers the request and returns true, or returns false to let Next handle it. */
export function handlePartyRoute(
  req: IncomingMessage,
  res: ServerResponse,
  search: CatalogSearch | CatalogRoutes,
  healthy: () => boolean = () => true
): boolean {
  const url = new URL(req.url ?? "/", "http://localhost");
  const routes: CatalogRoutes =
    typeof search === "function" ? { local: search } : search;
  if (url.pathname === LOG_REPORT.path && routes.logs) {
    handleLogs(req, res, routes.logs);
    return true;
  }
  if (req.method !== "GET" && req.method !== "HEAD") return false;
  if (url.pathname.startsWith(VIDEO_PREFIX)) {
    const file = url.pathname.slice(VIDEO_PREFIX.length);
    serveVideo(req, res, routes.videoPath?.(file) ?? null);
    return true;
  }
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
      catalogSearch(req, url, res, routes);
      return true;
    default:
      return pageRoute(url.pathname, url, req, res, routes);
  }
}

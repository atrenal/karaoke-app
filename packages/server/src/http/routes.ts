// The few HTTP routes the party server answers itself, ahead of Next.js: a health
// check and catalog search. Everything else falls through to Next.
import type { IncomingMessage, ServerResponse } from "node:http";
import {
  CATALOG_SEARCH,
  CONTRACT_VERSION,
  CatalogSearchQuerySchema,
  ERROR_CODES,
  PARTY_RULES,
  SONG_CATALOG,
  SongListQuerySchema,
  type CatalogSearchResult,
  type SongListQuery,
  type SongListResult,
  type HistoryPage,
  type Track,
} from "@karaoke/shared";
import { z } from "zod";
import { readBuildInfo } from "../build-info.ts";
import { VIDEO_PREFIX, serveVideo } from "./media.ts";
import type { RemoteSearch } from "../catalog/remote-search.ts";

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
  /** GET /api/songs: the song catalog (catalog/songlist.ts). */
  songs?: (query: SongListQuery) => SongListResult;
};

function songs(
  url: URL,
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
  sendJson(res, 200, read(parsed.data));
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

/** Answers the request and returns true, or returns false to let Next handle it. */
export function handlePartyRoute(
  req: IncomingMessage,
  res: ServerResponse,
  search: CatalogSearch | CatalogRoutes,
  healthy: () => boolean = () => true
): boolean {
  const url = new URL(req.url ?? "/", "http://localhost");
  if (req.method !== "GET" && req.method !== "HEAD") return false;
  if (url.pathname.startsWith(VIDEO_PREFIX)) {
    const routes = typeof search === "function" ? null : search;
    const file = url.pathname.slice(VIDEO_PREFIX.length);
    serveVideo(req, res, routes?.videoPath?.(file) ?? null);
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
      catalogSearch(
        req,
        url,
        res,
        typeof search === "function" ? { local: search } : search
      );
      return true;
    case "/api/songs": {
      const routes = typeof search === "function" ? null : search;
      if (!routes?.songs) return false;
      songs(url, res, routes.songs);
      return true;
    }
    case "/api/history": {
      const routes = typeof search === "function" ? null : search;
      if (!routes?.history) return false;
      history(url, res, routes.history);
      return true;
    }
    default:
      return false;
  }
}

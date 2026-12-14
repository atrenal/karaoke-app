// YouTube search over HTTP, guarded as CONTRACT.md asks before a quota-spending
// source is served: a joined guest or host token, rate limits per token and per
// address, a capped size, the source's cache, and local results with a notice when
// YouTube can't answer.
import {
  CATALOG_SEARCH,
  ERROR_CODES,
  type CatalogSearchResult,
} from "@karaoke/shared";
import { hashToken } from "../auth/secrets.ts";
import { SlidingWindow } from "../net/limits.ts";
import type { CatalogSearch } from "../http/routes.ts";
import type { YouTubeSource } from "./youtube.ts";

export const REMOTE_SEARCH_LIMITS = {
  windowMs: 60_000,
  perToken: 10,
  perAddress: 30,
};

export type RemoteSearchRequest = {
  query: string;
  limit: number;
  token: string | null;
  address: string;
};

export type RemoteSearchReply = {
  status: number;
  body: CatalogSearchResult | { code: string; message: string };
};

export type RemoteSearch = (
  request: RemoteSearchRequest
) => Promise<RemoteSearchReply>;

type Deps = {
  youtube: YouTubeSource;
  local: CatalogSearch;
  /** True for a token of a joined guest or an unlocked host. */
  isMember(token: string): boolean;
  now(): number;
};

export function createRemoteSearch(deps: Deps): RemoteSearch {
  const byToken = new SlidingWindow(REMOTE_SEARCH_LIMITS.windowMs);
  const byAddress = new SlidingWindow(REMOTE_SEARCH_LIMITS.windowMs);
  /** Tokens with a search running: one at a time each (yt-dlp is slow). */
  const busy = new Set<string>();

  return async ({ query, limit, token, address }) => {
    if (!token || !deps.isMember(token)) {
      return {
        status: 401,
        body: {
          code: ERROR_CODES.NOT_JOINED,
          message: "Join the party to search YouTube",
        },
      };
    }
    const now = deps.now();
    const who = hashToken(token);
    if (busy.has(who)) {
      return {
        status: 429,
        body: {
          code: ERROR_CODES.RATE_LIMITED,
          message: "Your last search is still running. Wait for it to finish",
        },
      };
    }
    if (
      byToken.count(now, who) >= REMOTE_SEARCH_LIMITS.perToken ||
      byAddress.count(now, address) >= REMOTE_SEARCH_LIMITS.perAddress
    ) {
      return {
        status: 429,
        body: {
          code: ERROR_CODES.RATE_LIMITED,
          message: "Lots of searches. Wait a minute and try again",
        },
      };
    }
    byToken.add(who, now);
    byAddress.add(address, now);
    const max = Math.min(limit, CATALOG_SEARCH.youtubeMax);
    busy.add(who);
    const answer = await deps.youtube
      .search(query, max)
      .finally(() => busy.delete(who));
    const tracks =
      answer.tracks.length === 0 && answer.notice
        ? deps.local(query, limit)
        : answer.tracks;
    const body: CatalogSearchResult = { query, tracks };
    if (answer.notice) body.notice = answer.notice;
    return { status: 200, body };
  };
}

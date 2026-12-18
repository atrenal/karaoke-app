// GET /api/songs: open like local search, so it is rate limited per address and
// overall, and a failure answers 500 instead of taking the server down.
import {
  ERROR_CODES,
  SONG_CATALOG,
  type SongListQuery,
  type SongListResult,
} from "@karaoke/shared";
import { SlidingWindow } from "../net/limits.ts";
import type { SongList } from "./songlist.ts";

export type SongsReply = { status: number; body: unknown };

type Deps = {
  list: SongList;
  /** The host's switch (rules.songCatalog). */
  enabled: () => boolean;
  now: () => number;
  log?: (message: string) => void;
};

/** A page, or why there is none (no file, indexing, host's off). */
export function songListResult(
  list: SongList,
  enabled: boolean,
  query: SongListQuery
): SongListResult {
  const status = !list.available
    ? "missing"
    : !enabled
      ? "off"
      : list.state === "ready"
        ? "ready"
        : "loading";
  if (status !== "ready") return { status, size: 0, songs: [], more: false };
  return { status, size: list.size, ...list.query(query) };
}

export function createSongsRoute(deps: Deps) {
  const window = new SlidingWindow(SONG_CATALOG.windowMs);
  return (query: SongListQuery, address: string): SongsReply => {
    const now = deps.now();
    if (
      window.count(now, address) >= SONG_CATALOG.perAddress ||
      window.count(now) >= SONG_CATALOG.perServer
    ) {
      return {
        status: 429,
        body: {
          code: ERROR_CODES.RATE_LIMITED,
          message: "Lots of searches. Wait a moment and try again",
        },
      };
    }
    window.add(address, now);
    try {
      return {
        status: 200,
        body: songListResult(deps.list, deps.enabled(), query),
      };
    } catch (error) {
      deps.log?.(`[songs] Song catalog query failed: ${String(error)}`);
      return {
        status: 500,
        body: {
          code: ERROR_CODES.INTERNAL,
          message: "The song catalog isn't working right now",
        },
      };
    }
  };
}

// The YouTube song source. Searches spend quota (100 of the free 10,000 units a
// day), so results are cached in SQLite per normalized query, identical searches in
// flight share one call, and a spent quota pauses searching for an hour instead of
// failing every request. A pasted link costs 1 unit, or nothing through oEmbed.
import {
  CATALOG_SEARCH,
  hasEstimatedLength,
  type Track,
} from "@karaoke/shared";
import type { Db } from "../store/db.ts";
import {
  SEARCH_MIN_SEC,
  YouTubeError,
  fetchOEmbed,
  fetchVideos,
  searchVideoIds,
  videoIdFromLink,
  type Fetch,
} from "./youtube-api.ts";
import type { KeylessSearch } from "./ytdlp-search.ts";

export const YOUTUBE_CACHE = {
  searchTtlMs: 24 * 60 * 60_000,
  trackTtlMs: 7 * 24 * 60 * 60_000,
  quotaPauseMs: 60 * 60_000,
};

export const NOTICES = {
  noKey:
    "YouTube search isn't set up on this party. Paste a YouTube link to add a song.",
  quota:
    "YouTube search is resting until the quota resets. Paste a YouTube link, or pick from these.",
  key: "YouTube search isn't working (the host should check the API key). Paste a YouTube link instead.",
  unavailable: "YouTube didn't answer. Try again in a moment.",
  search: "YouTube search isn't working right now. Paste a link instead.",
} as const;

export type SourceAnswer = { tracks: Track[]; notice?: string };

export type YouTubeSourceOptions = {
  db: Db;
  apiKey: string | null;
  now: () => number;
  fetch?: Fetch;
  log?: (message: string) => void;
  /** Search without a key (yt-dlp), when the host switched it on. */
  keyless?: KeylessSearch;
};

function normalize(query: string): string {
  return query.trim().toLowerCase().replace(/\s+/g, " ");
}

export class YouTubeSource {
  private readonly options: YouTubeSourceOptions;
  private readonly fetch: Fetch;
  private readonly inFlight = new Map<string, Promise<SourceAnswer>>();
  private pausedUntil = 0;
  private keyWarned = false;
  private searchWarned = false;

  constructor(options: YouTubeSourceOptions) {
    this.options = options;
    this.fetch = options.fetch ?? fetch;
  }

  get hasKey(): boolean {
    return Boolean(this.options.apiKey);
  }

  /** A track a search or link lookup found within the last week. */
  resolve(id: string): Track | undefined {
    const row = this.options.db
      .prepare(
        "SELECT track FROM youtube_tracks WHERE id = ? AND fetched_at > ?"
      )
      .get(id, this.options.now() - YOUTUBE_CACHE.trackTtlMs) as
      | { track: string }
      | undefined;
    return row ? (JSON.parse(row.track) as Track) : undefined;
  }

  /** A pasted link finds that one video; anything else searches. */
  search(query: string, max: number): Promise<SourceAnswer> {
    const videoId = videoIdFromLink(query.trim());
    const key = videoId ? `link:${videoId}` : normalize(query);
    if (!key) return Promise.resolve({ tracks: [] });
    const slice = (a: SourceAnswer) => ({
      ...a,
      tracks: a.tracks.slice(0, max),
    });
    const running = this.inFlight.get(key);
    if (running) return running.then(slice);
    const answer = (videoId ? this.lookup(videoId) : this.searchApi(key))
      .catch(error => this.failed(error))
      .finally(() => this.inFlight.delete(key));
    this.inFlight.set(key, answer);
    return answer.then(slice);
  }

  private canCallApi(): boolean {
    return this.hasKey && this.options.now() >= this.pausedUntil;
  }

  /** Always the full size, so a small `limit` can't shrink the cached answer. */
  private async searchApi(query: string): Promise<SourceAnswer> {
    const cached = this.cachedSearch(query);
    if (cached) return { tracks: cached };
    if (!this.canCallApi()) return this.searchKeyless(query);
    const { apiKey } = this.options as { apiKey: string };
    const q = /karaoke/i.test(query) ? query : `${query} karaoke`;
    const ids = await searchVideoIds(
      this.fetch,
      apiKey,
      q,
      CATALOG_SEARCH.youtubeMax
    );
    const tracks = await fetchVideos(this.fetch, apiKey, ids, SEARCH_MIN_SEC);
    this.save(tracks, query);
    return { tracks };
  }

  /** Without a key, or while its quota rests: yt-dlp, if the host allows it. */
  private async searchKeyless(query: string): Promise<SourceAnswer> {
    const keyless = this.options.keyless;
    if (!keyless?.enabled()) {
      return {
        tracks: [],
        notice: this.hasKey ? NOTICES.quota : NOTICES.noKey,
      };
    }
    const tracks = await keyless.search(query);
    this.searchWarned = false;
    this.save(tracks, query);
    return { tracks };
  }

  private async lookup(videoId: string): Promise<SourceAnswer> {
    const cached = this.resolve(`youtube:${videoId}`);
    // An oEmbed estimate is worth replacing once the API can give the real length.
    if (cached && !(hasEstimatedLength(cached) && this.canCallApi())) {
      return { tracks: [cached] };
    }
    let tracks: Track[] | null = null;
    if (this.canCallApi()) {
      try {
        tracks = await fetchVideos(this.fetch, this.options.apiKey!, [videoId]);
      } catch (error) {
        this.noteFailure(error); // then try oEmbed, which needs no quota
      }
    }
    tracks ??= [await fetchOEmbed(this.fetch, videoId)];
    if (tracks.length === 0) {
      return {
        tracks,
        notice:
          "That video can't play here: it's live, private, too long, or blocks embedding.",
      };
    }
    this.save(tracks);
    return { tracks };
  }

  private failed(error: unknown): SourceAnswer {
    if (!(error instanceof YouTubeError)) throw error;
    this.noteFailure(error);
    if (error.kind === "unplayable")
      return { tracks: [], notice: error.message };
    return { tracks: [], notice: NOTICES[error.kind] };
  }

  private noteFailure(error: unknown): void {
    if (!(error instanceof YouTubeError)) return;
    if (error.kind === "quota") {
      this.pausedUntil = this.options.now() + YOUTUBE_CACHE.quotaPauseMs;
      this.options.log?.(
        "[youtube] daily quota used up; searches pause for an hour"
      );
    } else if (error.kind === "key" && !this.keyWarned) {
      this.keyWarned = true;
      this.options.log?.(`[youtube] ${error.message}; check YOUTUBE_API_KEY`);
    } else if (error.kind === "search" && !this.searchWarned) {
      // Once until a search works again, not on every guest's tap.
      this.searchWarned = true;
      this.options.log?.(`[youtube] ${error.message}`);
    }
  }

  private cachedSearch(query: string): Track[] | null {
    const row = this.options.db
      .prepare(
        "SELECT video_ids FROM youtube_searches WHERE query = ? AND fetched_at > ?"
      )
      .get(query, this.options.now() - YOUTUBE_CACHE.searchTtlMs) as
      | { video_ids: string }
      | undefined;
    if (!row) return null;
    const ids = JSON.parse(row.video_ids) as string[];
    const tracks = ids.flatMap(id => this.resolve(`youtube:${id}`) ?? []);
    return tracks.length === ids.length ? tracks : null;
  }

  private save(tracks: readonly Track[], query?: string): void {
    const { db, now } = this.options;
    const at = now();
    const put = db.prepare(
      "INSERT OR REPLACE INTO youtube_tracks (id, track, fetched_at) VALUES (?, ?, ?)"
    );
    for (const t of tracks) put.run(t.id, JSON.stringify(t), at);
    if (query !== undefined && tracks.length > 0) {
      db.prepare(
        "INSERT OR REPLACE INTO youtube_searches (query, video_ids, fetched_at) VALUES (?, ?, ?)"
      ).run(query, JSON.stringify(tracks.map(t => t.sourceId)), at);
    }
    db.prepare("DELETE FROM youtube_searches WHERE fetched_at <= ?").run(
      at - YOUTUBE_CACHE.searchTtlMs
    );
    db.prepare("DELETE FROM youtube_tracks WHERE fetched_at <= ?").run(
      at - YOUTUBE_CACHE.trackTtlMs
    );
  }
}

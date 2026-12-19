// The song catalog over REST (GET /api/songs). Answers are validated against the
// contract, so a bad or stale server answer shows as an error, not a broken list.
import {
  SONG_CATALOG,
  SongListResultSchema,
  type SongListEntry,
  type SongListResult,
} from "@karaoke/shared";

export type SongListFilters = {
  q?: string;
  lang?: string | null;
  decade?: number | null;
  limit?: number;
  offset?: number;
};

/** Typing pause before the catalog is searched (the list and the suggestions). */
export const CATALOG_DEBOUNCE_MS = 250;

/** Requests in flight, by URL: the list and the suggestions share one. */
const inFlight = new Map<string, Promise<SongListResult>>();

async function load(
  url: string,
  fetchImpl: typeof fetch
): Promise<SongListResult> {
  const res = await fetchImpl(url, { cache: "no-store" });
  if (!res.ok) {
    const body = (await res.json().catch(() => null)) as {
      message?: unknown;
    } | null;
    throw new Error(
      typeof body?.message === "string"
        ? body.message
        : "Couldn't load the song catalog."
    );
  }
  return SongListResultSchema.parse(await res.json());
}

export function fetchSongList(
  filters: SongListFilters,
  fetchImpl: typeof fetch = fetch
): Promise<SongListResult> {
  const params = new URLSearchParams();
  if (filters.q?.trim()) params.set("q", filters.q.trim());
  if (filters.lang) params.set("lang", filters.lang);
  if (filters.decade) params.set("decade", String(filters.decade));
  if (filters.limit) params.set("limit", String(filters.limit));
  if (filters.offset) params.set("offset", String(filters.offset));
  const url = `/api/songs?${params}`;
  const pending = inFlight.get(url);
  if (pending) return pending;
  const request = load(url, fetchImpl).finally(() => inFlight.delete(url));
  inFlight.set(url, request);
  return request;
}

const LANGUAGE_NAMES: Record<string, string> = {
  en: "English",
  ja: "Japanese",
  ko: "Korean",
  fil: "Filipino",
  es: "Spanish",
  pt: "Portuguese",
  zh: "Chinese",
  fr: "French",
  de: "German",
  it: "Italian",
  id: "Indonesian",
  hi: "Hindi",
  other: "Other",
};

export function languageName(code: string): string {
  return LANGUAGE_NAMES[code] ?? code.toUpperCase();
}

/** Pasted YouTube links (and anything longer than a catalog query) skip the catalog. */
export function catalogQuery(text: string): string | null {
  if (text.length > SONG_CATALOG.queryMax) return null;
  if (/(youtube\.com|youtu\.be|youtube-nocookie\.com)\//i.test(text))
    return null;
  if (/^https?:\/\//i.test(text)) return null;
  return text;
}

/** "1999 · 3:45 · Japanese" from what the entry has. */
export function songDetails(song: SongListEntry): string {
  const parts: string[] = [];
  if (song.year) parts.push(String(song.year));
  if (song.durationSec) {
    const m = Math.floor(song.durationSec / 60);
    const s = String(song.durationSec % 60).padStart(2, "0");
    parts.push(`${m}:${s}`);
  }
  parts.push(languageName(song.language));
  return parts.join(" · ");
}

/** YouTube's own search page, for parties that can't search YouTube themselves. */
export function youtubeSearchUrl(query: string): string {
  return `https://www.youtube.com/results?search_query=${encodeURIComponent(query)}`;
}

// The song catalog over REST (GET /api/songs). Answers are validated against the
// contract, so a bad or stale server answer shows as an error, not a broken list.
import {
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

export async function fetchSongList(
  filters: SongListFilters,
  fetchImpl: typeof fetch = fetch
): Promise<SongListResult> {
  const params = new URLSearchParams();
  if (filters.q?.trim()) params.set("q", filters.q.trim());
  if (filters.lang) params.set("lang", filters.lang);
  if (filters.decade) params.set("decade", String(filters.decade));
  if (filters.limit) params.set("limit", String(filters.limit));
  if (filters.offset) params.set("offset", String(filters.offset));
  const res = await fetchImpl(`/api/songs?${params}`, { cache: "no-store" });
  if (!res.ok) throw new Error(`Song catalog failed (${res.status})`);
  return SongListResultSchema.parse(await res.json());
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

// Sorting and filtering for the phone's song lists. Generic over anything with a
// title and artist, so other song lists can share it.
import type { Track } from "@karaoke/shared";

export const SONG_SORTS = ["match", "title", "artist", "length"] as const;
export type SongSort = (typeof SONG_SORTS)[number];

export const SORT_LABELS: Record<SongSort, string> = {
  match: "Best match",
  title: "Song name",
  artist: "Artist",
  length: "Shortest",
};

export const SONG_FILTERS = ["all", "lyrics", "video"] as const;
export type SongFilter = (typeof SONG_FILTERS)[number];

export const FILTER_LABELS: Record<SongFilter, string> = {
  all: "All songs",
  lyrics: "Lyrics on the TV",
  video: "Karaoke videos",
};

export type Sortable = {
  title: string;
  artist: string;
  durationSec?: number | null;
};

const text = new Intl.Collator(undefined, {
  sensitivity: "base",
  numeric: true,
});

type Num = number | null | undefined;

/** Missing lengths go last. */
function byNumber(a: Num, b: Num) {
  if (a == null) return b == null ? 0 : 1;
  if (b == null) return -1;
  return a - b;
}

const COMPARE: Record<
  Exclude<SongSort, "match">,
  (a: Sortable, b: Sortable) => number
> = {
  title: (a, b) => text.compare(a.title, b.title),
  artist: (a, b) =>
    text.compare(a.artist, b.artist) || text.compare(a.title, b.title),
  length: (a, b) => byNumber(a.durationSec, b.durationSec),
};

/** A sorted copy; "match" keeps the server's order. Ties keep it too. */
export function sortSongs<T extends Sortable>(
  list: readonly T[],
  sort: SongSort
): T[] {
  if (sort === "match") return [...list];
  return [...list].sort(COMPARE[sort]);
}

export function filterTracks(
  tracks: readonly Track[],
  filter: SongFilter
): Track[] {
  if (filter === "all") return [...tracks];
  if (filter === "video") return tracks.filter(t => t.kind === "video");
  return tracks.filter(t => t.hasLyrics);
}

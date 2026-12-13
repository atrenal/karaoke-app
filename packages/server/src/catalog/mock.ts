// Mock catalog: invented artists and songs, so the party runs with no media server.
// The short "Soundcheck" tracks keep end-to-end tests quick. "Demo Song" is the one
// track with real audio and timed lyrics (public/demo/), so a new install can be
// tried end to end; it comes first so an empty search lists it at the top.
import { trackId, type Track, type TrackKind } from "@karaoke/shared";
import type { TrackResolver } from "../room/types.ts";

// [artist, album, [title, seconds, kind, hasLyrics][]]
type Row = [string, string, [string, number, TrackKind, boolean][]];

const ROWS: Row[] = [
  ["Karaoke Party", "Getting Started", [["Demo Song", 40, "audio", true]]],
  [
    "The Placeholders",
    "Lorem Ipsum Nights",
    [
      ["Neon Nights", 212, "audio", true],
      ["Default Settings", 187, "audio", true],
      ["Hello World Tonight", 236, "video", false],
    ],
  ],
  [
    "Velvet Static",
    "Signal & Noise",
    [
      ["Static Hearts", 241, "audio", true],
      ["Feedback Loop", 198, "video", false],
      ["Low Battery Love", 224, "audio", true],
    ],
  ],
  [
    "Midnight Karaoke Club",
    "Open Mic",
    [
      ["Sing It Back", 205, "audio", true],
      ["Microphone Check", 176, "audio", true],
      ["Encore Encore", 259, "video", false],
    ],
  ],
  [
    "Duet Machine",
    "Two Part Harmony",
    [
      ["You Take the High Notes", 230, "audio", true],
      ["Call and Response", 214, "audio", true],
    ],
  ],
  [
    "Sunset Arcade",
    "Insert Coin",
    [
      ["Player Two Has Joined", 193, "audio", true],
      ["High Score Heartbreak", 248, "video", false],
      ["Continue?", 181, "audio", true],
    ],
  ],
  [
    "Soundcheck",
    "Test Tones",
    [
      ["One Two One Two", 30, "audio", true],
      ["Quick Warm-Up", 45, "audio", true],
    ],
  ],
];

function slug(text: string): string {
  return text
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "");
}

export const MOCK_TRACKS: readonly Track[] = ROWS.flatMap(
  ([artist, album, songs]) =>
    songs.map(([title, durationSec, kind, hasLyrics]): Track => {
      const sourceId = `${slug(artist)}--${slug(title)}`;
      return {
        id: trackId("mock", sourceId),
        source: "mock",
        sourceId,
        title,
        artist,
        album,
        durationSec,
        kind,
        hasLyrics,
      };
    })
);

const BY_ID = new Map(MOCK_TRACKS.map(t => [t.id, t]));

export const resolveMockTrack: TrackResolver = id => BY_ID.get(id);

/** Case-insensitive match on title, artist or album. Empty query lists everything. */
export function searchMockTracks(query: string, limit = 50): Track[] {
  const q = query.trim().toLowerCase();
  return MOCK_TRACKS.filter(
    t =>
      !q ||
      t.title.toLowerCase().includes(q) ||
      t.artist.toLowerCase().includes(q) ||
      (t.album ?? "").toLowerCase().includes(q)
  ).slice(0, limit);
}

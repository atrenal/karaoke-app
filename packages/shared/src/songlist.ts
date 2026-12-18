// The song catalog: a large text list of popular songs (title, artist, year,
// length, language...) that guests browse and search. It holds no media: picking a
// song looks for a karaoke video of it on YouTube. GET /api/songs answers it.
import { z } from "zod";

export const SONG_CATALOG = {
  queryMax: 100,
  limitDefault: 30,
  limitMax: 100,
  /** Deep paging is refused: search instead. */
  offsetMax: 5000,
  /** Shown first in the language filter, in this order. */
  featuredLanguages: ["en", "ja", "ko", "fil"] as const,
  /** Every language with its own chip; "other" browses the rest. */
  chipLanguages: ["en", "ja", "ko", "fil", "es", "pt", "zh"] as const,
  /** Decades the filter offers (the catalog starts in 1980). */
  decades: [1980, 1990, 2000, 2010, 2020] as const,
  /** GET /api/songs is open, so it is rate limited per address and overall. */
  windowMs: 60_000,
  perAddress: 90,
  perServer: 1200,
};

/** ISO 639-1 codes, plus "fil" (Filipino) and "other". */
export const LanguageCodeSchema = z
  .string()
  .regex(/^[a-z]{2,5}$/)
  .max(5);

export const SongListQuerySchema = z.object({
  q: z.string().trim().max(SONG_CATALOG.queryMax).default(""),
  lang: LanguageCodeSchema.optional(),
  decade: z.coerce
    .number()
    .int()
    .refine(d => d % 10 === 0 && d >= 1900 && d <= 2100)
    .optional(),
  limit: z.coerce
    .number()
    .int()
    .min(1)
    .max(SONG_CATALOG.limitMax)
    .default(SONG_CATALOG.limitDefault),
  offset: z.coerce.number().int().min(0).max(SONG_CATALOG.offsetMax).default(0),
});
export type SongListQuery = z.infer<typeof SongListQuerySchema>;

export const SongListEntrySchema = z.object({
  /** The source's id (a MusicBrainz recording MBID); not a party track id. */
  id: z.string().min(1).max(64),
  title: z.string().min(1).max(500),
  artist: z.string().min(1).max(500),
  year: z.number().int().nullable(),
  /** Seconds. */
  durationSec: z.number().int().nonnegative().nullable(),
  language: z.string().max(8),
  /** 0–100, from the source (ListenBrainz listeners on a log scale). */
  popularity: z.number().int().min(0).max(100),
  genres: z.array(z.string().max(100)).max(10),
  album: z.string().max(500),
  explicit: z.boolean(),
});
export type SongListEntry = z.infer<typeof SongListEntrySchema>;

/**
 * "ready": songs answer. "loading": the server is indexing the catalog file (first
 * start, or the file changed). "missing": no catalog file. "off": the host switched
 * the catalog off for guests.
 */
export const SONG_CATALOG_STATUS = [
  "ready",
  "loading",
  "missing",
  "off",
] as const;
export type SongCatalogStatus = (typeof SONG_CATALOG_STATUS)[number];

export const SongListResultSchema = z.object({
  status: z.enum(SONG_CATALOG_STATUS),
  /** Songs in the whole catalog (0 unless ready). */
  size: z.number().int().nonnegative(),
  songs: z.array(SongListEntrySchema),
  /** More songs match past this page. */
  more: z.boolean(),
});
export type SongListResult = z.infer<typeof SongListResultSchema>;

/** rules.songCatalog: "unavailable" when the server has no catalog file. */
export const SONG_CATALOG_RULE = ["unavailable", "off", "on"] as const;

export const SetSongCatalogSchema = z.object({ on: z.boolean() });
export type SetSongCatalog = z.infer<typeof SetSongCatalogSchema>;

/** What a guest searches on YouTube to find a karaoke video of a catalog song. */
export function karaokeQuery(song: Pick<SongListEntry, "title" | "artist">) {
  const artist = song.artist.split(",")[0].trim();
  return `${artist} ${song.title} karaoke`.slice(0, 300);
}

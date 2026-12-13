import { z } from "zod";

/** Source-agnostic song. Clients only ever send a track id; the server resolves the rest. */
export const TRACK_SOURCES = ["mock", "youtube", "local"] as const;
export type TrackSource = (typeof TRACK_SOURCES)[number];

export const TRACK_KINDS = ["audio", "video"] as const;
export type TrackKind = (typeof TRACK_KINDS)[number];

/**
 * Opaque per source, no whitespace. A `local` sourceId must never be joined into a
 * filesystem path unsanitized: the local source maps ids to files through its own index.
 */
export const SourceIdSchema = z.string().min(1).max(256).regex(/^\S+$/);

/** Track ids are `${source}:${sourceId}`, so the source is visible without a lookup. */
export const TrackIdSchema = z
  .string()
  .max(300)
  .regex(/^(mock|youtube|local):\S+$/);

/** Thumbnails: absolute http(s) URLs or same-origin paths. No javascript:, data:, etc. */
export const ThumbnailUrlSchema = z
  .string()
  .max(2048)
  .refine(isSafeImageUrl, { message: "Must be an http(s) URL or a /path" });

export function isSafeImageUrl(value: string): boolean {
  if (/^\/(?!\/)/.test(value)) return true;
  try {
    const url = new URL(value);
    return url.protocol === "https:" || url.protocol === "http:";
  } catch {
    return false;
  }
}

export const TrackSchema = z
  .object({
    id: TrackIdSchema,
    source: z.enum(TRACK_SOURCES),
    sourceId: SourceIdSchema,
    title: z.string().min(1).max(300),
    artist: z.string().max(300),
    album: z.string().max(300).optional(),
    durationSec: z
      .number()
      .positive()
      .max(4 * 60 * 60),
    thumbnailUrl: ThumbnailUrlSchema.optional(),
    /** "video" plays full-screen with no lyric overlay (lyrics burned in). */
    kind: z.enum(TRACK_KINDS),
    hasLyrics: z.boolean(),
  })
  .refine(t => t.id === trackId(t.source, t.sourceId), {
    message: "id must be source:sourceId",
    path: ["id"],
  });

export type TrackId = z.infer<typeof TrackIdSchema>;
export type Track = z.infer<typeof TrackSchema>;

export function trackId(source: TrackSource, sourceId: string): TrackId {
  return `${source}:${sourceId}`;
}

/**
 * GET /api/catalog/search?q=&limit= (served from PR 2b). Results carry full tracks;
 * phones then send only the chosen track's id to add-song.
 */
export const CatalogSearchResultSchema = z.object({
  query: z.string(),
  tracks: z.array(TrackSchema),
});
export type CatalogSearchResult = z.infer<typeof CatalogSearchResultSchema>;

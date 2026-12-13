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

/** Query string of GET /api/catalog/search. An empty `q` lists the catalog. */
export const CATALOG_SEARCH = {
  queryMax: 100,
  limitDefault: 50,
  limitMax: 200,
};

export const CatalogSearchQuerySchema = z.object({
  q: z.string().trim().max(CATALOG_SEARCH.queryMax).default(""),
  limit: z.coerce
    .number()
    .int()
    .min(1)
    .max(CATALOG_SEARCH.limitMax)
    .default(CATALOG_SEARCH.limitDefault),
});
export type CatalogSearchQuery = z.infer<typeof CatalogSearchQuerySchema>;

/**
 * GET /api/catalog/search?q=&limit= results carry full tracks; phones then send only
 * the chosen track's id to add-song. A bad query string gets 400 with an
 * INVALID_PAYLOAD error body.
 */
export const CatalogSearchResultSchema = z.object({
  query: z.string(),
  tracks: z.array(TrackSchema),
});
export type CatalogSearchResult = z.infer<typeof CatalogSearchResultSchema>;

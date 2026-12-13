import { z } from "zod";

/** Source-agnostic song. Clients only ever send a track id; the server resolves the rest. */
export const TRACK_SOURCES = ["mock", "youtube", "local"] as const;
export type TrackSource = (typeof TRACK_SOURCES)[number];

export const TRACK_KINDS = ["audio", "video"] as const;
export type TrackKind = (typeof TRACK_KINDS)[number];

/** Track ids are `${source}:${sourceId}`, so the source is visible without a lookup. */
export const TrackIdSchema = z
  .string()
  .max(300)
  .regex(/^(mock|youtube|local):[^\s]+$/);

export const TrackSchema = z.object({
  id: TrackIdSchema,
  source: z.enum(TRACK_SOURCES),
  sourceId: z.string().min(1).max(256),
  title: z.string().min(1).max(300),
  artist: z.string().max(300),
  album: z.string().max(300).optional(),
  durationSec: z
    .number()
    .positive()
    .max(4 * 60 * 60),
  thumbnailUrl: z.string().max(2048).optional(),
  /** "video" plays full-screen with no lyric overlay (lyrics burned in). */
  kind: z.enum(TRACK_KINDS),
  hasLyrics: z.boolean(),
});

export type TrackId = z.infer<typeof TrackIdSchema>;
export type Track = z.infer<typeof TrackSchema>;

export function trackId(source: TrackSource, sourceId: string): TrackId {
  return `${source}:${sourceId}`;
}

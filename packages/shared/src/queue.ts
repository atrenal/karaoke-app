import { z } from "zod";
import { GuestIdSchema, QueueItemIdSchema } from "./ids.ts";
import { SingerSchema } from "./guest.ts";
import { TrackSchema } from "./track.ts";

export const QUEUE_ITEM_STATUSES = ["pending", "on-stage"] as const;
export type QueueItemStatus = (typeof QUEUE_ITEM_STATUSES)[number];

export const QueueItemSchema = z.object({
  id: QueueItemIdSchema,
  track: TrackSchema,
  guestId: GuestIdSchema,
  singer: SingerSchema,
  /** Server ms. */
  addedAt: z.number().int(),
  status: z.enum(QUEUE_ITEM_STATUSES),
});
export type QueueItem = z.infer<typeof QueueItemSchema>;

/** One of the viewer's own songs beyond the visible window. */
export const MyQueuedSongSchema = z.object({
  item: QueueItemSchema,
  /** 1-based position among pending songs. */
  position: z.number().int().positive(),
  /**
   * Server ms estimate of when it starts, or null while the room is stopped or the
   * song on stage is paused (any estimate would be confidently wrong).
   */
  etaAt: z.number().int().nullable(),
});
export type MyQueuedSong = z.infer<typeof MyQueuedSongSchema>;

/** Beyond the visible window, guests see only who is waiting, sorted by name, with a count. */
export const HiddenSingerSchema = SingerSchema.extend({
  songs: z.number().int().positive(),
});
export type HiddenSinger = z.infer<typeof HiddenSingerSchema>;

/**
 * The queue as one recipient sees it. The server builds it per socket:
 * TV and host get "full"; guests get "guest" (coming-soon obfuscation).
 * Neither includes the song on stage, which is the snapshot's currentItem.
 */
export const QueueViewSchema = z.discriminatedUnion("scope", [
  z.object({
    scope: z.literal("full"),
    items: z.array(QueueItemSchema),
  }),
  z.object({
    scope: z.literal("guest"),
    /** The next comingSoonCount pending songs, in order. */
    upcoming: z.array(QueueItemSchema),
    /** The viewer's own pending songs that are not in `upcoming`. */
    mine: z.array(MyQueuedSongSchema),
    later: z.array(HiddenSingerSchema),
    /** Total pending songs, visible or not. */
    total: z.number().int().nonnegative(),
  }),
]);
export type QueueView = z.infer<typeof QueueViewSchema>;

/**
 * The Party DJ: songs the server plays by itself when the queue runs out (see
 * CONTRACT.md, "Party DJ"). Not a guest: it never joins, holds no token and isn't
 * in `guests`. Its songs aren't scored.
 */
export const PARTY_DJ = {
  guestId: "g_party-dj",
  singer: { name: "Party DJ", avatarEmoji: "🌟", color: "#0d9488" },
} as const;

/** A song the Party DJ picked, not a guest. */
export function isPartyDjItem(item: { guestId: string }): boolean {
  return item.guestId === PARTY_DJ.guestId;
}

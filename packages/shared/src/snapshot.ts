import { z } from "zod";
import { CONTRACT_VERSION } from "./config.ts";
import { GuestIdSchema, QueueItemIdSchema, RoomCodeSchema } from "./ids.ts";
import { PublicGuestSchema } from "./guest.ts";
import { QueueItemSchema, QueueViewSchema } from "./queue.ts";
import { PhaseStateSchema } from "./phase.ts";
import { RatingSchema } from "./scoring.ts";

export const SCREENS = ["phone", "tv", "admin"] as const;
export type Screen = (typeof SCREENS)[number];

export const TV_ROLES = ["main", "mirror"] as const;
export type TvRole = (typeof TV_ROLES)[number];

export const SkipVoteSchema = z.object({
  queueItemId: QueueItemIdSchema,
  votes: z.number().int().nonnegative(),
  needed: z.number().int().positive(),
  youVoted: z.boolean(),
});
export type SkipVote = z.infer<typeof SkipVoteSchema>;

export const LastScoreSchema = z.object({
  queueItemId: QueueItemIdSchema,
  guestId: GuestIdSchema,
  title: z.string(),
  rating: RatingSchema,
});
export type LastScore = z.infer<typeof LastScoreSchema>;

/**
 * Server -> each socket, after every state change. Always the whole room as that
 * recipient may see it, so a missed snapshot is harmless: apply only if version is
 * greater than the last applied one. History and leaderboard are REST (scoresVersion
 * tells clients when to refetch).
 */
export const RoomSnapshotSchema = z.object({
  /** Monotonic per server process + boot; never reused after a restart. */
  version: z.number().int().nonnegative(),
  /** Server ms when the snapshot was built. Also a free clock-offset sample. */
  serverNow: z.number().int(),
  contractVersion: z.literal(CONTRACT_VERSION),
  roomCode: RoomCodeSchema,
  phase: PhaseStateSchema,
  /** The song on stage (bumper, song), or the song being scored (score). */
  currentItem: QueueItemSchema.nullable(),
  queue: QueueViewSchema,
  /**
   * Songs waiting for the host's approval, oldest first. Hosts see every one, a
   * phone only its own, and a TV none. Always empty while approval is off.
   */
  requests: z.array(QueueItemSchema),
  guests: z.array(PublicGuestSchema),
  skipVote: SkipVoteSchema.nullable(),
  lastScore: LastScoreSchema.nullable(),
  scoresVersion: z.number().int().nonnegative(),
  you: z.object({
    guestId: GuestIdSchema.nullable(),
    screen: z.enum(SCREENS),
    isHost: z.boolean(),
    tvRole: z.enum(TV_ROLES).nullable(),
  }),
  durations: z.object({
    bumperMs: z.number().int().nonnegative(),
    scoreMs: z.number().int().nonnegative(),
  }),
  rules: z.object({
    /** 0 means no limit. */
    perSingerLimit: z.number().int().nonnegative(),
    comingSoonCount: z.number().int().positive(),
    pinSet: z.boolean(),
    /** Guests' songs wait for the host to approve them before they join the queue. */
    approvalRequired: z.boolean(),
    /** Songs never wait for the host: a restart or a song added while stopped plays on. */
    autoplay: z.boolean(),
    /** Guests can play soundboard sounds on the TV. Off by default. */
    soundboard: z.boolean(),
  }),
});
export type RoomSnapshot = z.infer<typeof RoomSnapshotSchema>;

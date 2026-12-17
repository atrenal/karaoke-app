import { z } from "zod";
import {
  ActionIdSchema,
  GuestIdSchema,
  GuestTokenSchema,
  HostTokenSchema,
  PinSchema,
  QueueItemIdSchema,
  RoomCodeSchema,
  TvIdSchema,
} from "./ids.ts";
import { AvatarInputSchema, GuestNameSchema } from "./guest.ts";
import { TrackIdSchema } from "./track.ts";
import { SCREENS } from "./snapshot.ts";
import { PHASE_DURATIONS_MS, VIDEO_CACHE_SONGS } from "./config.ts";

// Client -> server payloads. Every one is acked ({ok,data} | {ok:false,code,message})
// except cheer. Mutating intents carry an actionId; a repeat gets the first answer.

/**
 * Phones must send the room code (from the QR link). The TV and admin screens send
 * it too (`/tv?room=`, `/admin?room=`), or a valid host token instead. A
 * contractVersion other than the server's is refused with CONTRACT_MISMATCH.
 */
export const JoinSchema = z
  .object({
    contractVersion: z.number().int().positive(),
    roomCode: RoomCodeSchema.optional(),
    screen: z.enum(SCREENS),
    /** Phones: present to resume, absent to register (then name is required). */
    guestToken: GuestTokenSchema.optional(),
    name: GuestNameSchema.optional(),
    avatarEmoji: AvatarInputSchema.optional(),
    hostToken: HostTokenSchema.optional(),
  })
  .refine(j => j.screen !== "phone" || j.roomCode !== undefined, {
    message: "Phones need the room code",
    path: ["roomCode"],
  })
  .refine(j => j.roomCode !== undefined || j.hostToken !== undefined, {
    message: "Open this screen with its room code link, or unlock it as host",
    path: ["roomCode"],
  });
export const JoinResultSchema = z.object({
  guestId: GuestIdSchema.nullable(),
  /** Returned only when a new guest is registered. */
  guestToken: GuestTokenSchema.nullable(),
  isHost: z.boolean(),
  /**
   * Returned only when this join made a new phone guest the party's host: the
   * first guest to join while no PIN is set and nobody holds host rights.
   */
  hostToken: HostTokenSchema.nullable(),
});

export const UpdateProfileSchema = z.object({
  actionId: ActionIdSchema,
  name: GuestNameSchema.optional(),
  avatarEmoji: AvatarInputSchema.optional(),
});

/** Ack data is { serverNow }; the client samples RTT around it. */
export const TimeSyncSchema = z.object({ clientSentAt: z.number() });
export const TimeSyncResultSchema = z.object({
  clientSentAt: z.number(),
  serverNow: z.number().int(),
});

/** Ask for a fresh snapshot (after reconnect). Ack data is the snapshot. */
export const ResyncSchema = z.object({});

export const AddSongSchema = z.object({
  actionId: ActionIdSchema,
  trackId: TrackIdSchema,
});
export const AddSongResultSchema = z.object({
  queueItemId: QueueItemIdSchema,
  /** True when the song waits for the host's approval; position and etaAt are null then. */
  awaitingApproval: z.boolean(),
  /** 1-based among pending songs, after fair-rotation placement. */
  position: z.number().int().positive().nullable(),
  /** Null while the room is stopped or the current song is paused. */
  etaAt: z.number().int().nullable(),
});

export const RemoveSongSchema = z.object({
  actionId: ActionIdSchema,
  queueItemId: QueueItemIdSchema,
});

/**
 * Host only. While required, guests' songs wait as requests until approved.
 * Turning it off queues every waiting request, oldest first.
 */
export const SetApprovalSchema = z.object({
  actionId: ActionIdSchema,
  required: z.boolean(),
});

/**
 * Host only. On: a YouTube video that refuses to play embedded is fetched with
 * yt-dlp and played from the server instead of failing. Off by default.
 */
export const SetVideoFallbackSchema = z.object({
  actionId: ActionIdSchema,
  on: z.boolean(),
});

/**
 * Host only. Autoplay on: songs never wait for the host. A server restart, or a
 * song added while stopped, starts the next song by itself.
 */
export const SetAutoplaySchema = z.object({
  actionId: ActionIdSchema,
  on: z.boolean(),
});

/** Host only. Deletes every video the fallback fetched. */
export const ClearVideoCacheSchema = z.object({ actionId: ActionIdSchema });

/**
 * Host only. How many played videos the yt-dlp cache keeps (oldest go first),
 * besides the song on stage and the next one. 5 by default.
 */
export const SetVideoCacheSongsSchema = z.object({
  actionId: ActionIdSchema,
  songs: z.number().int().min(VIDEO_CACHE_SONGS.min).max(VIDEO_CACHE_SONGS.max),
});

/**
 * Host only. On: with no YouTube API key, guests search YouTube by name through
 * yt-dlp. Off by default.
 */
export const SetKeylessSearchSchema = z.object({
  actionId: ActionIdSchema,
  on: z.boolean(),
});

/**
 * Host only. On ("yt-dlp first"): every YouTube song is fetched with yt-dlp as its
 * bumper starts and plays from the server's copy; YouTube's embedded player is the
 * backup when yt-dlp or the copy fails. Off by default.
 */
export const SetForceYtdlpSchema = z.object({
  actionId: ActionIdSchema,
  on: z.boolean(),
});

/**
 * Host only. A song from the party's history (its queue item id there) joins the
 * queue again for the same singer: at its fair place, or next.
 */
export const RequeueSongSchema = z.object({
  actionId: ActionIdSchema,
  queueItemId: QueueItemIdSchema,
  next: z.boolean().default(false),
});

/** Host only. Queues a waiting request. Rejecting one is remove-song. */
export const ApproveSongSchema = z.object({
  actionId: ActionIdSchema,
  queueItemId: QueueItemIdSchema,
});

/** Host only. beforeId null moves the item to the end. */
export const MoveSongSchema = z.object({
  actionId: ActionIdSchema,
  queueItemId: QueueItemIdSchema,
  beforeId: QueueItemIdSchema.nullable(),
});

export const PlaybackSchema = z.discriminatedUnion("action", [
  z.object({ actionId: ActionIdSchema, action: z.literal("play") }),
  z.object({ actionId: ActionIdSchema, action: z.literal("pause") }),
  z.object({ actionId: ActionIdSchema, action: z.literal("restart") }),
  z.object({ actionId: ActionIdSchema, action: z.literal("stop") }),
  z.object({
    actionId: ActionIdSchema,
    action: z.literal("seek"),
    positionSec: z.number().nonnegative(),
  }),
  z.object({
    actionId: ActionIdSchema,
    action: z.literal("volume"),
    volume: z.number().min(0).max(1),
  }),
  z.object({
    actionId: ActionIdSchema,
    action: z.literal("mute"),
    muted: z.boolean(),
  }),
]);

/** Host only: ends the current song immediately, unscored. */
export const SkipSchema = z.object({ actionId: ActionIdSchema });

export const VoteSkipSchema = z.object({
  actionId: ActionIdSchema,
  queueItemId: QueueItemIdSchema,
});

/** Main TV only. Progress about every 5 s; ended and error once per item. */
export const PlaybackReportSchema = z.discriminatedUnion("kind", [
  z.object({
    kind: z.literal("progress"),
    queueItemId: QueueItemIdSchema,
    positionSec: z.number().nonnegative(),
    /** The media's real length, when the catalog only had an estimate (YouTube). */
    durationSec: z
      .number()
      .positive()
      .max(4 * 60 * 60)
      .optional(),
  }),
  z.object({ kind: z.literal("ended"), queueItemId: QueueItemIdSchema }),
  z.object({
    kind: z.literal("error"),
    queueItemId: QueueItemIdSchema,
    message: z.string().max(500),
  }),
]);

export const HostUnlockSchema = z.object({ pin: PinSchema });
export const HostUnlockResultSchema = z.object({
  hostToken: HostTokenSchema,
  expiresAt: z.number().int(),
});

/**
 * host-unlock and set-pin work before join too, so a TV or admin screen opened
 * without its room code can unlock with the PIN and then join with the host token.
 */
/** First set needs no auth; changing needs the current PIN and revokes all host tokens. */
export const SetPinSchema = z.object({
  pin: PinSchema,
  currentPin: PinSchema.optional(),
});

/**
 * Host only. Without tvId, the TV that sends it becomes main. With tvId, that TV
 * becomes main, sent from any host screen; the main TV before it becomes a mirror.
 */
export const TvClaimSchema = z.object({
  actionId: ActionIdSchema,
  tvId: TvIdSchema.optional(),
});

const PhaseMsSchema = z.number().int().min(0).max(PHASE_DURATIONS_MS.max);

/**
 * Host only. The "up next" bumper and score screen lengths, from the next phase
 * on. 0 skips that screen; null goes back to the server's default (env or built-in).
 */
export const SetDurationsSchema = z.object({
  actionId: ActionIdSchema,
  bumperMs: PhaseMsSchema.nullable(),
  scoreMs: PhaseMsSchema.nullable(),
});

/**
 * Host only. Stops playback, clears the queue, forgets every guest and sends phones
 * to the "party's over" screen. newRoomCode also replaces the room code.
 */
export const EndPartySchema = z.object({
  actionId: ActionIdSchema,
  newRoomCode: z.boolean(),
});

export type Join = z.infer<typeof JoinSchema>;
export type JoinResult = z.infer<typeof JoinResultSchema>;
export type UpdateProfile = z.infer<typeof UpdateProfileSchema>;
export type TimeSync = z.infer<typeof TimeSyncSchema>;
export type TimeSyncResult = z.infer<typeof TimeSyncResultSchema>;
export type AddSong = z.infer<typeof AddSongSchema>;
export type AddSongResult = z.infer<typeof AddSongResultSchema>;
export type RemoveSong = z.infer<typeof RemoveSongSchema>;
export type MoveSong = z.infer<typeof MoveSongSchema>;
export type SetApproval = z.infer<typeof SetApprovalSchema>;
export type ApproveSong = z.infer<typeof ApproveSongSchema>;
export type SetVideoFallback = z.infer<typeof SetVideoFallbackSchema>;
export type SetForceYtdlp = z.infer<typeof SetForceYtdlpSchema>;
export type SetVideoCacheSongs = z.infer<typeof SetVideoCacheSongsSchema>;
export type SetAutoplay = z.infer<typeof SetAutoplaySchema>;
export type RequeueSong = z.infer<typeof RequeueSongSchema>;
export type Playback = z.infer<typeof PlaybackSchema>;
export type Skip = z.infer<typeof SkipSchema>;
export type VoteSkip = z.infer<typeof VoteSkipSchema>;
export type PlaybackReport = z.infer<typeof PlaybackReportSchema>;
export type HostUnlock = z.infer<typeof HostUnlockSchema>;
export type HostUnlockResult = z.infer<typeof HostUnlockResultSchema>;
export type SetPin = z.infer<typeof SetPinSchema>;
export type TvClaim = z.infer<typeof TvClaimSchema>;
export type SetDurations = z.infer<typeof SetDurationsSchema>;
export type EndParty = z.infer<typeof EndPartySchema>;

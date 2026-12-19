import { z } from "zod";
import { SONG_CATALOG_RULE } from "./songlist.ts";
import { CONTRACT_VERSION } from "./config.ts";
import {
  GuestIdSchema,
  HostIdSchema,
  QueueItemIdSchema,
  RoomCodeSchema,
  TvIdSchema,
} from "./ids.ts";
import { PublicGuestSchema } from "./guest.ts";
import { QueueItemSchema, QueueViewSchema } from "./queue.ts";
import { PhaseStateSchema } from "./phase.ts";
import { RatingSchema } from "./scoring.ts";

export const SCREENS = ["phone", "tv", "admin"] as const;
export type Screen = (typeof SCREENS)[number];

export const TV_ROLES = ["main", "mirror"] as const;
export type TvRole = (typeof TV_ROLES)[number];

/**
 * A connected TV. number is its label ("TV 2"): the lowest one free when it joined,
 * shown on the screen itself so the host can tell the TVs apart.
 */
export const TvScreenSchema = z.object({
  id: TvIdSchema,
  number: z.number().int().positive(),
  role: z.enum(TV_ROLES),
  /** The TV this snapshot is for. */
  you: z.boolean(),
});
export type TvScreen = z.infer<typeof TvScreenSchema>;

/**
 * A device with host rights (one host token) and the screens it has open now. A
 * host sees every connected one; revoke-host takes its rights away.
 */
export const HostSessionSchema = z.object({
  id: HostIdSchema,
  /** The guest's name when one of its screens is a phone. */
  guestName: z.string().nullable(),
  screens: z.array(z.enum(SCREENS)),
  /** Numbers of the TVs it has open. */
  tvNumbers: z.array(z.number().int().positive()),
  /** The device this snapshot is for. */
  you: z.boolean(),
});
export type HostSession = z.infer<typeof HostSessionSchema>;

/** Longest host announcement, and how long the TVs show it. */
export const ANNOUNCEMENT_RULES = { maxLength: 120, showMs: 12_000 } as const;

/** A host's message shown on the TVs until `until` (server ms). */
export const AnnouncementSchema = z.object({
  text: z.string().min(1).max(ANNOUNCEMENT_RULES.maxLength),
  until: z.number().int(),
});
export type Announcement = z.infer<typeof AnnouncementSchema>;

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
/** What the yt-dlp fallback's host setting can be (see CONTRACT.md, Video fallback). */
export const VIDEO_FALLBACK = ["unavailable", "off", "on"] as const;

/**
 * The song on stage is played from a file the server fetched, because YouTube
 * refused to play it embedded: "fetching" while yt-dlp works (the clock is paused),
 * then "ready" with the file's same-origin URL.
 */
export const DownloadSchema = z.discriminatedUnion("status", [
  z.object({
    queueItemId: QueueItemIdSchema,
    status: z.literal("fetching"),
    url: z.null(),
    /** How far yt-dlp has got, 0 to 1; absent until it says. */
    progress: z.number().min(0).max(1).optional(),
  }),
  z.object({
    queueItemId: QueueItemIdSchema,
    status: z.literal("ready"),
    url: z.string().regex(/^\/media\/video\/[A-Za-z0-9_-]{11}\.(mp4|webm)$/),
  }),
]);
export type Download = z.infer<typeof DownloadSchema>;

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
  /** Only for the song on stage, and only while the fallback handles it. */
  download: DownloadSchema.nullable(),
  /**
   * Connected TVs by number. Hosts see every one, a TV only itself, a phone none.
   */
  tvs: z.array(TvScreenSchema),
  /** Connected host devices. Hosts only; empty for everyone else. */
  hosts: z.array(HostSessionSchema),
  /** The host's message on the TVs, while it shows. */
  announcement: AnnouncementSchema.nullable(),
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
    /**
     * False when the host turned the PIN off: TV and admin screens get host rights
     * when they join, and host-unlock needs no PIN.
     */
    pinRequired: z.boolean(),
    /** Last call: guests can't add songs; hosts still can. */
    queueLocked: z.boolean(),
    /** Guests' songs wait for the host to approve them before they join the queue. */
    approvalRequired: z.boolean(),
    /** "unavailable" when the server has no yt-dlp. */
    videoFallback: z.enum(VIDEO_FALLBACK),
    /** Space the fetched videos take on the server. */
    videoCacheBytes: z.number().int().nonnegative(),
    /** Played videos the cache keeps, besides the song on stage and the next one. */
    videoCacheSongs: z.number().int().positive(),
    /** YouTube search by name with yt-dlp when there's no API key; "unavailable" without yt-dlp. */
    keylessSearch: z.enum(VIDEO_FALLBACK),
    /** yt-dlp first: YouTube songs play from a copy, the embed as backup; "unavailable" without yt-dlp. */
    forceYtdlp: z.enum(VIDEO_FALLBACK),
    /** Songs never wait for the host: a restart or a song added while stopped plays on. */
    autoplay: z.boolean(),
    /** Party DJ: a related song plays when the queue runs out after a song. */
    autoDj: z.boolean(),
    /** Guests can play soundboard sounds on the TV. Off by default. */
    soundboard: z.boolean(),
    /** The main TV plays music between songs. On by default. */
    gapMusic: z.boolean(),
    /** Guests browse the song catalog; "unavailable" when the server has no catalog file. */
    songCatalog: z.enum(SONG_CATALOG_RULE),
  }),
});
export type RoomSnapshot = z.infer<typeof RoomSnapshotSchema>;

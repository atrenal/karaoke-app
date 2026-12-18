// Shared constants: one place for every number the server and clients must agree on.
// Values here are defaults; the server may override a few from env (see CONTRACT.md).

/** Bumped whenever a wire shape changes incompatibly. Clients compare it with /api/config. */
export const CONTRACT_VERSION = 17;

export const AVATARS = [
  "🎤",
  "🎸",
  "🦄",
  "🐱",
  "🐶",
  "🦊",
  "🐼",
  "🐸",
  "🌟",
  "🔥",
  "🍕",
  "👽",
] as const;
export type Avatar = (typeof AVATARS)[number];
export const DEFAULT_AVATAR: Avatar = "🎤";

/** Assigned by join order and stored against the guest token, so it survives reconnects. */
export const COLORS = [
  "#9333ea",
  "#2563eb",
  "#db2777",
  "#16a34a",
  "#ea580c",
  "#0d9488",
  "#dc2626",
  "#ca8a04",
] as const;

export const CHEER_EMOJIS = [
  "🔥",
  "❤️",
  "🎤",
  "👏",
  "😂",
  "🙌",
  "😍",
  "🕺",
  "💃",
  "🤘",
  "🎉",
  "🌟",
] as const;
export type CheerEmoji = (typeof CHEER_EMOJIS)[number];

export const PARTY_RULES = {
  nameMaxLength: 20,
  /** Pending songs plus the one on stage; 0 means no limit. Env PER_SINGER_LIMIT sets one. */
  perSingerLimit: 0,
  /** Hidden window: guests see this many upcoming songs in order. Also the fair-rotation lock-in. */
  comingSoonCount: 5,
  skipVoteRatio: 0.5,
  /** A guest counts as an eligible voter if seen within this window. */
  voterActiveWindowMs: 5 * 60_000,
  /** A dropped guest keeps its vote, and a dropped main TV keeps playing, for this long. */
  disconnectGraceMs: 30_000,
  /** The server re-anchors the clock only when the main TV reports more drift than this. */
  driftThresholdSec: 1.5,
  /** If the main TV never reports "ended", the server ends the song this long after its duration. */
  endFallbackSec: 5,
  hostTokenTtlMs: 12 * 60 * 60_000,
  idempotencyWindowMs: 10 * 60_000,
  idempotencyMaxPerClient: 100,
  timeSyncIntervalMs: 30_000,
  pinMinLength: 4,
  pinMaxLength: 8,
  /**
   * Wrong PINs, per client address: every pinFailuresPerLockout-th wrong PIN locks
   * the address out for pinLockoutBaseMs, doubling with each lockout up to
   * pinLockoutMaxMs. Kept in SQLite, so a restart doesn't reset it. A correct PIN,
   * or pinFailureResetMs without a wrong one, clears the count.
   */
  pinFailuresPerLockout: 5,
  pinLockoutBaseMs: 60_000,
  pinLockoutMaxMs: 60 * 60_000,
  pinFailureResetMs: 24 * 60 * 60_000,
  /** Wrong PINs across all clients: a sliding window, in memory. */
  pinFailureWindowMs: 60_000,
  pinFailuresTotal: 20,
  /** Wrong room codes per client address in a sliding minute, before RATE_LIMITED. */
  roomCodeFailuresPerClient: 10,
  roomCodeFailureWindowMs: 60_000,
  /**
   * Every socket's events, cheer batches included: a token bucket of this many
   * events, refilled one per socketEventRefillMs. A socket that keeps sending
   * after socketAbuseLimit refusals in a row is disconnected.
   */
  socketEventBurst: 30,
  socketEventRefillMs: 100,
  socketAbuseLimit: 200,
  /** A song ended within this many seconds of its duration counts as complete. */
  completionToleranceSec: 5,
  historyPageDefault: 50,
  historyPageMax: 200,
} as const;

/**
 * Default phase lengths. Env NEXT_SONG_DURATION / RATING_ANIMATION_DURATION override,
 * and the host's set-durations overrides both. 0 skips the phase.
 */
export const PHASE_DURATIONS_MS = {
  /** Long enough to read who's up and load their video, short enough not to drag. */
  bumper: 5_000,
  score: 6_000,
  /** The most the host may set either one to. */
  max: 30_000,
} as const;

export const CHEER_RULES = {
  /** Phones batch taps and flush this often. */
  batchIntervalMs: 300,
  /** A batch whose taps add up to more than this (all emoji together) is dropped. */
  maxTapsPerBatch: 50,
  /**
   * Server-side rate limit per guest: a token bucket holding up to this many batches,
   * refilled one batch per batchRefillMs. Batches with no token are dropped silently.
   */
  batchBucketSize: 3,
  batchRefillMs: 250,
  maxBurstsPerSec: 8,
  tvHeartPoolSize: 50,
  meterFillPerTap: 0.08,
  meterHalfLifeMs: 1_500,
  /** Applause starts once the meter stays at or above this for applauseHoldMs... */
  applauseOnLevel: 0.7,
  applauseHoldMs: 1_000,
  /** ...and can only start again after the meter has dropped below this. */
  applauseRearmLevel: 0.3,
  scoreMaxPoints: 18,
  scoreDistinctCheerersCap: 6,
  /**
   * The hype meter the TV shows: every tap during the song fills it (the singer's
   * too, paused or not), and so does each soundboard sound. Not part of the score.
   */
  hypeFillPerTap: 0.1,
  hypeTapsPerSound: 4,
  /** At this level the hype meter blows up into the TV's full-screen VFX and empties. */
  hypeBlastLevel: 0.95,
} as const;

/** How many played videos the yt-dlp cache keeps, besides the song on stage and the next. */
export const VIDEO_CACHE_SONGS = { default: 5, min: 1, max: 50 } as const;

/** The shortest "up next" screen once the next song's video is ready, in ms. */
export const BUMPER_MIN_MS = 3_000;

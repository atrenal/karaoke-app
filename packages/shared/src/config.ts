// Shared constants: one place for every number the server and clients must agree on.
// Values here are defaults; the server may override a few from env (see CONTRACT.md).

/** Bumped whenever a wire shape changes incompatibly. Clients compare it with /api/config. */
export const CONTRACT_VERSION = 1;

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

export const CHEER_EMOJIS = ["🔥", "❤️", "🎤", "👏", "😂", "🙌"] as const;
export type CheerEmoji = (typeof CHEER_EMOJIS)[number];

export const PARTY_RULES = {
  nameMaxLength: 20,
  /** Pending songs plus the one on stage. Env PER_SINGER_LIMIT overrides. */
  perSingerLimit: 3,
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
} as const;

/** Default phase lengths. Env NEXT_SONG_DURATION / RATING_ANIMATION_DURATION override. */
export const PHASE_DURATIONS_MS = {
  bumper: 15_000,
  score: 15_000,
} as const;

export const CHEER_RULES = {
  /** Phones batch taps and flush this often. */
  batchIntervalMs: 300,
  /** Batches claiming more taps than this are dropped silently (anti-cheat, not anti-fun). */
  maxTapsPerBatch: 50,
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
} as const;

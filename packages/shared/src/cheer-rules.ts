// Cheering: rate limiting, the meter, applause hysteresis and crowd points.
import { CHEER_RULES } from "./config.ts";
import { clamp } from "./rules.ts";

export type TokenBucket = { tokens: number; updatedAt: number };

export function fullBucket(now: number): TokenBucket {
  return { tokens: CHEER_RULES.batchBucketSize, updatedAt: now };
}

/**
 * Per-guest cheer rate limit. Refills one token per batchRefillMs up to
 * batchBucketSize; a batch is allowed only if a whole token is available.
 */
export function takeCheerToken(
  bucket: TokenBucket,
  now: number
): { allowed: boolean; bucket: TokenBucket } {
  const elapsed = Math.max(0, now - bucket.updatedAt);
  const tokens = Math.min(
    CHEER_RULES.batchBucketSize,
    bucket.tokens + elapsed / CHEER_RULES.batchRefillMs
  );
  if (tokens < 1) return { allowed: false, bucket: { tokens, updatedAt: now } };
  return { allowed: true, bucket: { tokens: tokens - 1, updatedAt: now } };
}

/** Cheer meter after `dtMs` of decay (negative treated as 0) plus `taps` new taps. */
export function meterStep(level: number, dtMs: number, taps: number) {
  const dt = Math.max(0, dtMs);
  const decayed = level * Math.pow(0.5, dt / CHEER_RULES.meterHalfLifeMs);
  return clamp(decayed + Math.max(0, taps) * CHEER_RULES.meterFillPerTap, 0, 1);
}

export type ApplauseState = {
  on: boolean;
  /** False after a burst until the meter drops below applauseRearmLevel. */
  armed: boolean;
  /** Server ms the meter first reached applauseOnLevel in this run, or null. */
  highSince: number | null;
};

export const APPLAUSE_IDLE: Readonly<ApplauseState> = Object.freeze({
  on: false,
  armed: true,
  highSince: null,
});

/**
 * Applause hysteresis: on after the meter is held high, off when it drops, and only
 * re-armed once it falls below the re-arm level. Always returns a fresh object.
 */
export function applauseStep(
  state: Readonly<ApplauseState>,
  level: number,
  now: number
): ApplauseState {
  if (level < CHEER_RULES.applauseRearmLevel) return { ...APPLAUSE_IDLE };
  if (level < CHEER_RULES.applauseOnLevel) {
    return { on: false, armed: state.armed && !state.on, highSince: null };
  }
  if (!state.armed) return { ...state };
  const highSince = state.highSince ?? now;
  const on = now - highSince >= CHEER_RULES.applauseHoldMs;
  return { on, armed: true, highSince };
}

/**
 * Time-weighted average of the meter while the song was playing: each sample's level
 * weighted by how long it held. Paused time has no samples, so it doesn't count.
 */
export function averageMeter(
  samples: readonly { level: number; durationMs: number }[]
): number {
  const total = samples.reduce((n, s) => n + Math.max(0, s.durationMs), 0);
  if (total === 0) return 0;
  const weighted = samples.reduce(
    (n, s) => n + clamp(s.level, 0, 1) * Math.max(0, s.durationMs),
    0
  );
  return weighted / total;
}

/** Crowd points for a song (0..scoreMaxPoints): half breadth, half average intensity. */
export function cheerPoints(distinctCheerers: number, averageLevel: number) {
  const cap = CHEER_RULES.scoreDistinctCheerersCap;
  const breadth = Math.min(Math.max(0, distinctCheerers), cap) / cap;
  const intensity = clamp(averageLevel, 0, 1);
  return CHEER_RULES.scoreMaxPoints * (0.5 * breadth + 0.5 * intensity);
}

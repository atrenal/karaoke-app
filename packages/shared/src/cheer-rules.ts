// Cheering: rate limiting, the meter and applause hysteresis (scoring: crowd-score.ts).
import { CHEER_RULES } from "./config.ts";
import { clamp, takeToken, type TokenBucket } from "./rules.ts";

export function fullBucket(now: number): TokenBucket {
  return { tokens: CHEER_RULES.batchBucketSize, updatedAt: now };
}

/**
 * Per-guest cheer rate limit. Refills one token per batchRefillMs up to
 * batchBucketSize; a batch is allowed only if a whole token is available.
 */
export function takeCheerToken(bucket: TokenBucket, now: number) {
  return takeToken(bucket, now, {
    size: CHEER_RULES.batchBucketSize,
    refillMs: CHEER_RULES.batchRefillMs,
  });
}

/**
 * Cheer meter after `dtMs` of decay (negative treated as 0) plus `taps` new taps,
 * each worth `fillPerTap` (the hype meter passes hypeFillPerTap).
 */
export function meterStep(
  level: number,
  dtMs: number,
  taps: number,
  fillPerTap: number = CHEER_RULES.meterFillPerTap
) {
  const dt = Math.max(0, dtMs);
  const decayed = level * Math.pow(0.5, dt / CHEER_RULES.meterHalfLifeMs);
  return clamp(decayed + Math.max(0, taps) * fillPerTap, 0, 1);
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

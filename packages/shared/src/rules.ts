// Pure party rules shared by the server (authoritative) and clients (display only).
// No I/O, no clocks: every time is passed in, so the same inputs give the same answer.
import { CHEER_RULES, COLORS, PARTY_RULES } from "./config.ts";
import type { Clock } from "./phase.ts";

const clamp = (v: number, lo: number, hi: number) =>
  Math.min(hi, Math.max(lo, v));

/** Playback position (seconds) at server time `now`, clamped to the song. */
export function positionAt(clock: Clock, now: number, durationSec: number) {
  const elapsed = (clock.rate * (now - clock.anchorServerMs)) / 1000;
  return clamp(clock.anchorPositionSec + elapsed, 0, durationSec);
}

/** Server ms when the song reaches its end, or null while paused. */
export function songEndsAt(clock: Clock, durationSec: number): number | null {
  if (clock.rate === 0) return null;
  const left = Math.max(0, durationSec - clock.anchorPositionSec);
  return Math.round(clock.anchorServerMs + left * 1000);
}

/** True when a TV-reported position is far enough off to re-anchor the clock. */
export function needsReanchor(expectedSec: number, reportedSec: number) {
  return Math.abs(expectedSec - reportedSec) > PARTY_RULES.driftThresholdSec;
}

export type TimeSample = {
  clientSentAt: number;
  serverNow: number;
  clientReceivedAt: number;
};

/**
 * serverTime ≈ clientTime + offset. Uses the fastest third of the samples (least
 * queuing noise) and takes their median offset. Returns 0 with no samples.
 */
export function estimateClockOffset(samples: readonly TimeSample[]): number {
  if (samples.length === 0) return 0;
  const scored = samples
    .map(s => {
      const rtt = s.clientReceivedAt - s.clientSentAt;
      return { rtt, offset: s.serverNow - (s.clientSentAt + rtt / 2) };
    })
    .sort((a, b) => a.rtt - b.rtt);
  const best = scored
    .slice(0, Math.max(1, Math.ceil(scored.length / 3)))
    .map(s => s.offset)
    .sort((a, b) => a - b);
  const mid = best.length >> 1;
  const median = best.length % 2 ? best[mid] : (best[mid - 1] + best[mid]) / 2;
  return Math.round(median);
}

/**
 * Votes needed to skip, from guests active in the last voterActiveWindowMs, the singer
 * excluded. Never less than one, so with 1 or 2 eligible phones a single vote skips.
 */
export function votesNeeded(eligibleVoters: number): number {
  return Math.max(1, Math.ceil(PARTY_RULES.skipVoteRatio * eligibleVoters));
}

/** Songs counted against the per-singer limit: pending plus the one on stage. */
export function singerLoad(
  items: readonly { guestId: string; status: string }[],
  guestId: string
): number {
  return items.filter(i => i.guestId === guestId).length;
}

export type EtaInput = {
  /** Seconds left of the song on stage (0 if none). */
  currentRemainingSec: number;
  /** True if the room is in the song phase, so a score phase still follows. */
  songOnStage: boolean;
  /** Durations of the pending songs, in queue order. */
  pendingDurationsSec: readonly number[];
  bumperMs: number;
  scoreMs: number;
};

/**
 * Seconds until the pending song at `index` (0-based) starts singing:
 * the rest of the current song and its score, then bumper + song + score for each
 * song ahead, then this song's own bumper.
 */
export function waitBeforeSec(input: EtaInput, index: number): number {
  const bumper = input.bumperMs / 1000;
  const score = input.scoreMs / 1000;
  let wait = input.currentRemainingSec + (input.songOnStage ? score : 0);
  for (const d of input.pendingDurationsSec.slice(0, index)) {
    wait += bumper + d + score;
  }
  return Math.round(wait + bumper);
}

/** Cheer meter after `dtMs` of decay plus `taps` new taps. */
export function meterStep(level: number, dtMs: number, taps: number) {
  const decayed = level * Math.pow(0.5, dtMs / CHEER_RULES.meterHalfLifeMs);
  return clamp(decayed + taps * CHEER_RULES.meterFillPerTap, 0, 1);
}

export type ApplauseState = {
  on: boolean;
  /** False after a burst until the meter drops below applauseRearmLevel. */
  armed: boolean;
  /** Server ms the meter first reached applauseOnLevel in this run, or null. */
  highSince: number | null;
};

export const APPLAUSE_IDLE: ApplauseState = {
  on: false,
  armed: true,
  highSince: null,
};

/** Applause hysteresis: on after a held high, off when it drops, rearmed once low. */
export function applauseStep(
  state: ApplauseState,
  level: number,
  now: number
): ApplauseState {
  if (level < CHEER_RULES.applauseRearmLevel) return APPLAUSE_IDLE;
  if (level < CHEER_RULES.applauseOnLevel) {
    return { on: false, armed: state.armed && !state.on, highSince: null };
  }
  if (!state.armed) return state;
  const highSince = state.highSince ?? now;
  const on = now - highSince >= CHEER_RULES.applauseHoldMs;
  return { on, armed: true, highSince };
}

/** Crowd points for a song (0..scoreMaxPoints): half breadth, half average intensity. */
export function cheerPoints(distinctCheerers: number, averageMeter: number) {
  const cap = CHEER_RULES.scoreDistinctCheerersCap;
  const breadth = Math.min(Math.max(0, distinctCheerers), cap) / cap;
  const intensity = clamp(averageMeter, 0, 1);
  return CHEER_RULES.scoreMaxPoints * (0.5 * breadth + 0.5 * intensity);
}

/** Guest colors cycle through the palette by join order. */
export function colorForIndex(index: number): string {
  const n = COLORS.length;
  return COLORS[((index % n) + n) % n];
}

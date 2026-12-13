// Pure party rules shared by the server (authoritative) and clients (display only).
// No I/O, no clocks: every time is passed in, so the same inputs give the same answer.
import { COLORS, PARTY_RULES } from "./config.ts";
import type { Clock } from "./phase.ts";

export const clamp = (v: number, lo: number, hi: number) =>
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

/** Where a seek lands: inside the song, at least 1 s before its end. */
export function clampSeek(positionSec: number, durationSec: number): number {
  return clamp(positionSec, 0, Math.max(0, durationSec - 1));
}

/**
 * Share of the song that was sung, for scoring. Within completionToleranceSec of the
 * end counts as the whole song (media durations are often a little off).
 */
export function completionFor(positionSec: number, durationSec: number) {
  if (durationSec <= 0) return 1;
  if (positionSec >= durationSec - PARTY_RULES.completionToleranceSec) return 1;
  return clamp(positionSec / durationSec, 0, 1);
}

export type TimeSample = {
  clientSentAt: number;
  serverNow: number;
  clientReceivedAt: number;
};

/**
 * serverTime ≈ clientTime + offset. Ignores samples with a negative round trip
 * (a clock jump mid-sample), then uses the fastest third of the rest (least queuing
 * noise) and takes their median offset. Returns 0 with no usable samples.
 */
export function estimateClockOffset(samples: readonly TimeSample[]): number {
  const scored = samples
    .map(s => {
      const rtt = s.clientReceivedAt - s.clientSentAt;
      return { rtt, offset: s.serverNow - (s.clientSentAt + rtt / 2) };
    })
    .filter(s => s.rtt >= 0)
    .sort((a, b) => a.rtt - b.rtt);
  if (scored.length === 0) return 0;
  const best = scored
    .slice(0, Math.max(1, Math.ceil(scored.length / 3)))
    .map(s => s.offset)
    .sort((a, b) => a - b);
  const mid = best.length >> 1;
  const median = best.length % 2 ? best[mid] : (best[mid - 1] + best[mid]) / 2;
  return Math.round(median);
}

/**
 * Guests who may vote to skip: seen (any event, including the 30 s time-sync a
 * phone sends while its page is open) within voterActiveWindowMs, singer excluded.
 */
export function eligibleVoterIds(
  guests: readonly { id: string; lastSeenAt: number }[],
  singerId: string,
  now: number
): string[] {
  return guests
    .filter(g => g.id !== singerId)
    .filter(g => now - g.lastSeenAt <= PARTY_RULES.voterActiveWindowMs)
    .map(g => g.id);
}

/**
 * Votes needed to skip. Never less than one, so with 1 or 2 eligible phones a single
 * vote skips.
 */
export function votesNeeded(eligibleVoters: number): number {
  return Math.max(1, Math.ceil(PARTY_RULES.skipVoteRatio * eligibleVoters));
}

/** True once the eligible votes reach the quorum for the current eligible set. */
export function skipReached(
  voterIds: readonly string[],
  eligibleIds: readonly string[]
): boolean {
  const eligible = new Set(eligibleIds);
  const counted = voterIds.filter(id => eligible.has(id)).length;
  return counted > 0 && counted >= votesNeeded(eligible.size);
}

export type TokenBucket = { tokens: number; updatedAt: number };

/**
 * Token bucket: refills one token per refillMs up to size; an event is allowed only
 * if a whole token is there. Always returns a fresh bucket.
 */
export function takeToken(
  bucket: TokenBucket,
  now: number,
  limits: { size: number; refillMs: number }
): { allowed: boolean; bucket: TokenBucket } {
  const elapsed = Math.max(0, now - bucket.updatedAt);
  const tokens = Math.min(
    limits.size,
    bucket.tokens + elapsed / limits.refillMs
  );
  if (tokens < 1) return { allowed: false, bucket: { tokens, updatedAt: now } };
  return { allowed: true, bucket: { tokens: tokens - 1, updatedAt: now } };
}

/** Guest colors cycle through the palette by join order. */
export function colorForIndex(index: number): string {
  const n = COLORS.length;
  return COLORS[((index % n) + n) % n];
}

// Crowd scoring: a song scores by how the room reacted, measured against how this
// party usually reacts. A loud party has to get louder than usual for a top grade; in
// a quiet one a few cheers go a long way. No reaction at all scores 0.
import { z } from "zod";
import { clamp } from "./rules.ts";

export const CROWD_SCORE = {
  /** A soundboard sound from a guest counts as this many of their taps. */
  tapsPerSound: 4,
  /** Reactions are per minute sung, but a song shorter than this counts as this long. */
  minPlayedMs: 60_000,
  /** Where a new party's baseline starts (reaction per minute). */
  startBaseline: 6,
  /** The baseline never drops below this, so one tap in a silent party isn't an A+. */
  minBaseline: 2,
  /** One song moves the baseline by at most this share once a party is under way... */
  baselineWeight: 0.25,
  /** ...and counts as at most this many times the baseline when it does. */
  maxSongRatio: 3,
  /** A song exactly at the baseline scores 100 × (1 − 1/base) = 75. */
  curveBase: 4,
} as const;

/** How this party usually reacts: an average of past songs' reactions. Stored. */
export const CrowdBaselineSchema = z.object({
  /** Scored songs that went into it. */
  songs: z.number().int().nonnegative(),
  /** Reaction per minute that scores 75. */
  level: z.number().nonnegative(),
});
export type CrowdBaseline = z.infer<typeof CrowdBaselineSchema>;

export const CROWD_BASELINE_START: Readonly<CrowdBaseline> = Object.freeze({
  songs: 0,
  level: CROWD_SCORE.startBaseline,
});

/**
 * A song's reaction per minute sung: each guest's taps count with diminishing returns
 * (√taps), so a room of people cheering beats one person hammering the button.
 */
export function crowdReaction(
  tapsPerGuest: Iterable<number>,
  playedMs: number
): number {
  let sum = 0;
  for (const taps of tapsPerGuest) sum += Math.sqrt(Math.max(0, taps));
  const minutes = Math.max(playedMs, CROWD_SCORE.minPlayedMs) / 60_000;
  return sum / minutes;
}

/** 0–100 for a reaction against the baseline: 0 → 0, baseline → 75, 2× → 94. */
export function crowdScore(reaction: number, baseline: CrowdBaseline): number {
  if (!(reaction > 0)) return 0;
  const ratio = reaction / Math.max(baseline.level, CROWD_SCORE.minBaseline);
  return clamp(100 * (1 - Math.pow(CROWD_SCORE.curveBase, -ratio)), 0, 100);
}

/**
 * The baseline after a scored song. Early songs move it more (the start value counts
 * as one song), later ones by baselineWeight. A wild song counts as at most
 * maxSongRatio × the baseline, so one standout doesn't sink the next singer.
 */
export function crowdBaselineStep(
  baseline: CrowdBaseline,
  reaction: number
): CrowdBaseline {
  const level = Math.max(baseline.level, CROWD_SCORE.minBaseline);
  const seen = clamp(reaction, 0, level * CROWD_SCORE.maxSongRatio);
  const weight = Math.max(CROWD_SCORE.baselineWeight, 1 / (baseline.songs + 2));
  return {
    songs: baseline.songs + 1,
    level: Math.max(CROWD_SCORE.minBaseline, level + weight * (seen - level)),
  };
}

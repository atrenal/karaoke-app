// Song rating: the crowd's reaction against the party's baseline (crowd-score.ts in
// the contract), minus a vote-skip penalty. No reaction, no score.
import {
  crowdScore,
  gradeFor,
  type CrowdBaseline,
  type Grade,
  type Rating,
} from "@karaoke/shared";

const MESSAGES: Record<string, readonly string[]> = {
  A: [
    "Absolute superstar!",
    "The crowd is on its feet!",
    "Legendary performance!",
  ],
  B: [
    "Great job, the room loved it!",
    "Solid vocals, big energy!",
    "That was a real crowd-pleaser!",
  ],
  C: ["Nice effort, keep it up!", "Good vibes all round!"],
  D: ["Brave performance, respect!", "You warmed up the room!"],
  F: ["Every star starts somewhere!", "Points for courage!"],
};

const SILENT_MESSAGE = "No cheers, no score! Make some noise for the next one.";

export const VOTE_SKIP_PENALTY = 15;

/** djb2 string hash, so the same queue item always gets the same message. */
export function hashString(text: string): number {
  let h = 5381;
  for (let i = 0; i < text.length; i++)
    h = ((h << 5) + h + text.charCodeAt(i)) | 0;
  return h >>> 0;
}

/** mulberry32 PRNG. */
export function seededRandom(seed: number): () => number {
  let a = seed;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function messageFor(grade: Grade, pick: number): string {
  const list = MESSAGES[grade[0]];
  return list[Math.floor(pick * list.length) % list.length];
}

/**
 * score = crowdScore(reaction, baseline) − 15 if vote-skipped, rounded and clamped to
 * 0–100. A song nobody reacted to scores 0.
 */
export function rateSong(
  queueItemId: string,
  reaction: number,
  baseline: CrowdBaseline,
  voteSkipped: boolean
): Rating {
  const raw =
    crowdScore(reaction, baseline) - (voteSkipped ? VOTE_SKIP_PENALTY : 0);
  const score = Math.round(Math.min(100, Math.max(0, raw)));
  const grade = gradeFor(score);
  if (!(reaction > 0)) return { grade, score, message: SILENT_MESSAGE };
  const pick = seededRandom(hashString(queueItemId))();
  return { grade, score, message: messageFor(grade, pick) };
}

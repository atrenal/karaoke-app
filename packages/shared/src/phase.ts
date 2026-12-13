import { z } from "zod";
import { QueueItemIdSchema } from "./ids.ts";

/**
 * Server-owned room phase.
 * lobby: nothing queued or waiting for the host to start.
 * bumper: the "Next up" splash before a song.
 * song: a song is on stage (playing or paused).
 * score: the rating animation after a song.
 * stopped: the host stopped playback; the current song stays first in the queue.
 */
export const PHASES = {
  lobby: "lobby",
  bumper: "bumper",
  song: "song",
  score: "score",
  stopped: "stopped",
} as const;
export type Phase = (typeof PHASES)[keyof typeof PHASES];
export const PhaseSchema = z.enum(PHASES);

/**
 * Playback clock. Position at server time t is
 * anchorPositionSec + rate * (t - anchorServerMs) / 1000, clamped to [0, duration].
 * rate 0 means paused. Re-anchored on every play, pause, seek and drift correction.
 */
export const ClockSchema = z.object({
  anchorServerMs: z.number().int(),
  anchorPositionSec: z.number().nonnegative(),
  rate: z.union([z.literal(0), z.literal(1)]),
});
export type Clock = z.infer<typeof ClockSchema>;

export const PhaseStateSchema = z.object({
  phase: PhaseSchema,
  /** Server ms the phase began. */
  startedAt: z.number().int(),
  /**
   * Server ms the phase ends on its own: bumper and score always; song only while playing
   * (derived from the clock, never stored); null otherwise.
   */
  endsAt: z.number().int().nullable(),
  currentItemId: QueueItemIdSchema.nullable(),
  /** Present only in the song phase. */
  clock: ClockSchema.nullable(),
  volume: z.number().min(0).max(1),
  muted: z.boolean(),
});
export type PhaseState = z.infer<typeof PhaseStateSchema>;

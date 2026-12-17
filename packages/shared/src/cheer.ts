import { z } from "zod";
import { CHEER_EMOJIS, CHEER_RULES } from "./config.ts";
import { GuestIdSchema, QueueItemIdSchema } from "./ids.ts";

export const CheerEmojiSchema = z.enum(CHEER_EMOJIS);

/** Sum of all taps in a batch. */
export function batchTotal(counts: Partial<Record<string, number>>): number {
  return Object.values(counts).reduce<number>((n, c) => n + (c ?? 0), 0);
}

/**
 * Phone -> server every batchIntervalMs. Fire-and-forget (no ack): cheering is lossy
 * by design. A batch whose taps add up to more than maxTapsPerBatch (all emoji
 * together) fails validation and is dropped whole. The server also rate-limits
 * batches per guest (CHEER_RULES.batchBucketSize / batchRefillMs).
 */
export const CheerBatchSchema = z.object({
  counts: z
    .partialRecord(
      CheerEmojiSchema,
      z.number().int().positive().max(CHEER_RULES.maxTapsPerBatch)
    )
    .refine(counts => batchTotal(counts) <= CHEER_RULES.maxTapsPerBatch, {
      message: `At most ${CHEER_RULES.maxTapsPerBatch} taps per batch`,
    })
    .refine(counts => batchTotal(counts) > 0, { message: "Empty batch" }),
});
export type CheerBatch = z.infer<typeof CheerBatchSchema>;

export const CheerBurstSchema = z.object({
  emoji: CheerEmojiSchema,
  count: z.number().int().positive(),
  guestId: GuestIdSchema,
});
export type CheerBurst = z.infer<typeof CheerBurstSchema>;

/**
 * Server -> TV and phones on its own channel (not part of the room snapshot),
 * at most maxBurstsPerSec. The meter and applause flag ride along so the TV doesn't
 * need a snapshot to animate.
 */
export const CheerTickSchema = z.object({
  /** Increases by one per tick within a server boot; clients drop out-of-order ticks. */
  seq: z.number().int().nonnegative(),
  /** The song the meter belongs to, or null outside the song phase. */
  queueItemId: QueueItemIdSchema.nullable(),
  bursts: z.array(CheerBurstSchema),
  /**
   * The hype meter, 0..1: every tap of the song fills it, it decays with
   * meterHalfLifeMs, empties on each blast and resets per song.
   */
  meter: z.number().min(0).max(1),
  applause: z.boolean(),
  /** Hype blasts so far in this song; the TV plays its VFX when this goes up. */
  blasts: z.number().int().nonnegative(),
});
export type CheerTick = z.infer<typeof CheerTickSchema>;

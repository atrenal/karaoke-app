import { z } from "zod";
import { CHEER_EMOJIS, CHEER_RULES } from "./config.ts";
import { GuestIdSchema } from "./ids.ts";

export const CheerEmojiSchema = z.enum(CHEER_EMOJIS);

/**
 * Phone -> server, at most every batchIntervalMs. Fire-and-forget (no ack): cheering is
 * lossy by design. Batches over maxTapsPerBatch taps are dropped whole.
 */
export const CheerBatchSchema = z.object({
  counts: z.partialRecord(
    CheerEmojiSchema,
    z.number().int().positive().max(CHEER_RULES.maxTapsPerBatch)
  ),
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
  bursts: z.array(CheerBurstSchema),
  /** 0..1, decays with meterHalfLifeMs, reset per song. */
  meter: z.number().min(0).max(1),
  applause: z.boolean(),
});
export type CheerTick = z.infer<typeof CheerTickSchema>;

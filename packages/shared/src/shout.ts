// Shout-outs: a guest taps a short phrase ("You got this!") and it pops up on the
// TV beside the lyrics with their name, to cheer the singer on. Always on; lossy
// and rate-limited like cheering.
import { z } from "zod";
import { GuestIdSchema } from "./ids.ts";

export const SHOUT_OUTS = [
  "got-this",
  "sing-it",
  "legend",
  "high-note",
  "goosebumps",
  "love-you",
  "louder",
  "encore",
] as const;
export type ShoutOut = (typeof SHOUT_OUTS)[number];

/** What the phone button and the TV bubble say for each shout-out. */
export const SHOUT_OUT_LABELS: Readonly<
  Record<ShoutOut, { icon: string; text: string }>
> = {
  "got-this": { icon: "💪", text: "You got this!" },
  "sing-it": { icon: "🎶", text: "Sing it!" },
  legend: { icon: "👑", text: "Legend!" },
  "high-note": { icon: "🎯", text: "Hit that note!" },
  goosebumps: { icon: "🥶", text: "Goosebumps!" },
  "love-you": { icon: "💖", text: "We love you!" },
  louder: { icon: "📢", text: "Louder!" },
  encore: { icon: "🔁", text: "Encore!" },
};

export const SHOUT_OUT_RULES = {
  /** Per guest: a bucket of this many shout-outs, refilled one per guestRefillMs. */
  guestBucketSize: 2,
  guestRefillMs: 4_000,
  /** Room-wide: no shout-out shows sooner than this after the last one. */
  roomGapMs: 500,
} as const;

export const ShoutOutSchema = z.enum(SHOUT_OUTS);

/** Phone -> server, unacked. Dropped silently from a non-guest or over a rate limit. */
export const SendShoutOutSchema = z.object({ shout: ShoutOutSchema });
export type SendShoutOut = z.infer<typeof SendShoutOutSchema>;

/** Server -> joined sockets when a shout-out is let through. The TV shows it. */
export const ShoutOutEventSchema = z.object({
  /** Increases by one per shout-out within a server boot. */
  seq: z.number().int().positive(),
  shout: ShoutOutSchema,
  guestId: GuestIdSchema,
});
export type ShoutOutEvent = z.infer<typeof ShoutOutEventSchema>;

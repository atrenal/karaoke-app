// The soundboard: guests play short recorded sounds on the main TV. Off until the host turns
// it on; lossy and rate-limited like cheering.
import { z } from "zod";
import { ActionIdSchema, GuestIdSchema } from "./ids.ts";

export const SOUNDS = [
  "applause",
  "cheer",
  "airhorn",
  "drumroll",
  "rimshot",
  "scratch",
  "laugh",
  "ooh",
  "tada",
  "trombone",
] as const;
export type Sound = (typeof SOUNDS)[number];

/** Button label and icon for each sound, shared by the phone and the TV. */
export const SOUND_LABELS: Readonly<
  Record<Sound, { icon: string; name: string }>
> = {
  applause: { icon: "👏", name: "Applause" },
  cheer: { icon: "🙌", name: "Cheer" },
  airhorn: { icon: "📯", name: "Air horn" },
  drumroll: { icon: "🥁", name: "Drum roll" },
  rimshot: { icon: "🎭", name: "Ba-dum-tss" },
  scratch: { icon: "💿", name: "Scratch" },
  laugh: { icon: "😂", name: "Laugh" },
  ooh: { icon: "😮", name: "Oooh" },
  tada: { icon: "🎉", name: "Ta-da" },
  trombone: { icon: "🎺", name: "Sad trombone" },
};

export const SOUNDBOARD_RULES = {
  /** Per guest: a bucket of this many sounds, refilled one per guestRefillMs. */
  guestBucketSize: 2,
  guestRefillMs: 5_000,
  /** Room-wide: no sound starts sooner than this after the last one. */
  roomGapMs: 1_500,
} as const;

export const SoundSchema = z.enum(SOUNDS);

/** Phone -> server, unacked. Dropped silently while off or over a rate limit. */
export const PlaySoundSchema = z.object({ sound: SoundSchema });
export type PlaySound = z.infer<typeof PlaySoundSchema>;

/** Host only. Turns the soundboard on or off for the room (off by default). */
export const SetSoundboardSchema = z.object({
  actionId: ActionIdSchema,
  enabled: z.boolean(),
});
export type SetSoundboard = z.infer<typeof SetSoundboardSchema>;

/** Server -> joined sockets when a sound is let through. Only the main TV plays it. */
export const SoundEventSchema = z.object({
  /** Increases by one per sound within a server boot. */
  seq: z.number().int().positive(),
  sound: SoundSchema,
  guestId: GuestIdSchema,
});
export type SoundEvent = z.infer<typeof SoundEventSchema>;

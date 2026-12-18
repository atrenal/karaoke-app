// The soundboard: guests play short recorded sounds on the main TV. Off until the host turns
// it on; lossy and rate-limited like cheering.
import { z } from "zod";
import { ActionIdSchema, GuestIdSchema } from "./ids.ts";

export const SOUNDS = [
  "airhorn",
  "siren",
  "drop",
  "scratch",
  "cheer",
  "woo",
  "applause",
  "whistle",
  "partyhorn",
  "drumroll",
  "tada",
  "rimshot",
] as const;
export type Sound = (typeof SOUNDS)[number];

/** Button label and icon for each sound, shared by the phone and the TV. */
export const SOUND_LABELS: Readonly<
  Record<Sound, { icon: string; name: string }>
> = {
  airhorn: { icon: "📯", name: "Air horn" },
  siren: { icon: "🚨", name: "Siren" },
  drop: { icon: "🔊", name: "Bass drop" },
  scratch: { icon: "💿", name: "Scratch" },
  cheer: { icon: "🏟️", name: "Crowd roar" },
  woo: { icon: "🙌", name: "Woo!" },
  applause: { icon: "👏", name: "Ovation" },
  whistle: { icon: "😘", name: "Wolf whistle" },
  partyhorn: { icon: "🥳", name: "Party horn" },
  drumroll: { icon: "🥁", name: "Drum roll" },
  tada: { icon: "🎉", name: "Ta-da" },
  rimshot: { icon: "🎭", name: "Ba-dum-tss" },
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

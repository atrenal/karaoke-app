import { z } from "zod";
import { AVATARS, DEFAULT_AVATAR, PARTY_RULES } from "./config.ts";
import type { Avatar } from "./config.ts";
import { GuestIdSchema } from "./ids.ts";

/** Trimmed, whitespace-collapsed, 1..20 characters, no control characters. */
export const GuestNameSchema = z
  .string()
  .transform(s => s.replace(/\s+/g, " ").trim())
  .pipe(
    z
      .string()
      .min(1)
      .max(PARTY_RULES.nameMaxLength)
      // eslint-disable-next-line no-control-regex
      .regex(/^[^\u0000-\u001f\u007f]+$/)
  );

export const AvatarSchema = z.enum(AVATARS);

/** Unknown emoji fall back to the microphone rather than failing the join. */
export function normalizeAvatar(value: unknown): Avatar {
  return (AVATARS as readonly unknown[]).includes(value)
    ? (value as Avatar)
    : DEFAULT_AVATAR;
}

export const ColorSchema = z.string().regex(/^#[0-9a-f]{6}$/);

/** What everyone may see about a guest. The token never appears here. */
export const PublicGuestSchema = z.object({
  id: GuestIdSchema,
  name: z.string(),
  avatarEmoji: AvatarSchema,
  color: ColorSchema,
  online: z.boolean(),
});

/** The part of a guest copied onto each queue item, so history survives renames. */
export const SingerSchema = PublicGuestSchema.pick({
  name: true,
  avatarEmoji: true,
  color: true,
});

export type GuestName = z.infer<typeof GuestNameSchema>;
export type PublicGuest = z.infer<typeof PublicGuestSchema>;
export type Singer = z.infer<typeof SingerSchema>;

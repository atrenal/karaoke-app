import { z } from "zod";
import { AVATARS, DEFAULT_AVATAR, PARTY_RULES } from "./config.ts";
import type { Avatar } from "./config.ts";
import { GuestIdSchema } from "./ids.ts";

/** Length in Unicode code points, so an emoji or accented letter counts once. */
export function codePointLength(text: string): number {
  return [...text].length;
}

/**
 * Trimmed, whitespace-collapsed, 1..20 code points (a combined emoji such as a family
 * may count as several), at most 80 UTF-16 units, no control characters.
 */
export const GuestNameSchema = z
  .string()
  .max(200)
  .transform(s => s.replace(/\s+/g, " ").trim())
  .pipe(
    z
      .string()
      .min(1)
      .max(4 * PARTY_RULES.nameMaxLength)
      .refine(s => codePointLength(s) <= PARTY_RULES.nameMaxLength, {
        message: `At most ${PARTY_RULES.nameMaxLength} characters`,
      })
      // eslint-disable-next-line no-control-regex
      .regex(/^[^\u0000-\u001f\u007f]+$/)
  );

/** Avatars as the server sends them: always one of AVATARS. */
export const AvatarSchema = z.enum(AVATARS);

/** Unknown emoji fall back to the microphone rather than failing the join. */
export function normalizeAvatar(value: unknown): Avatar {
  return (AVATARS as readonly unknown[]).includes(value)
    ? (value as Avatar)
    : DEFAULT_AVATAR;
}

/** Avatars as clients send them: anything unknown becomes the microphone. */
export const AvatarInputSchema = z.string().max(32).transform(normalizeAvatar);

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

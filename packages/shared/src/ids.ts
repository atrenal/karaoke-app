import { z } from "zod";
import { PARTY_RULES } from "./config.ts";

/** Room codes skip I and O so they can't be confused with 1 and 0. */
export const ROOM_CODE_ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ";
/** Typed codes are trimmed and upper-cased before matching, so "kraz " is accepted. */
export const RoomCodeSchema = z
  .string()
  .trim()
  .toUpperCase()
  .regex(/^[A-HJ-NP-Z]{4}$/);

/** Secret, issued by the server, kept in the phone's localStorage. Never broadcast. */
export const GuestTokenSchema = z.string().regex(/^[A-Za-z0-9_-]{32,64}$/);
/** Public id used in snapshots so tokens never leave the server. */
export const GuestIdSchema = z.string().regex(/^g_[A-Za-z0-9_-]{8,32}$/);
export const HostTokenSchema = z.string().regex(/^[A-Za-z0-9_-]{32,64}$/);
/** A connected TV screen, for the host's TV list. New on every connection. */
export const TvIdSchema = z.string().regex(/^tv_[A-Za-z0-9_-]{8,32}$/);
/** A host device (one host token) in the host's list. Derived from the token's hash. */
export const HostIdSchema = z.string().regex(/^host_[A-Za-z0-9_-]{8,32}$/);
export const QueueItemIdSchema = z.string().regex(/^q_[A-Za-z0-9_-]{8,32}$/);
/**
 * Client-generated per action so retries are answered once.
 * Not a UUID: crypto.randomUUID() is missing on plain-http LAN pages.
 */
export const ActionIdSchema = z.string().regex(/^[A-Za-z0-9_-]{8,64}$/);
export const PinSchema = z
  .string()
  .regex(
    new RegExp(`^\\d{${PARTY_RULES.pinMinLength},${PARTY_RULES.pinMaxLength}}$`)
  );

const URL_SAFE =
  "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_";

/** Random URL-safe id. Works in browsers on insecure origins and in Node. */
export function randomId(length = 16): string {
  const bytes = new Uint8Array(length);
  globalThis.crypto.getRandomValues(bytes);
  let out = "";
  for (const b of bytes) out += URL_SAFE[b & 63];
  return out;
}

export function newActionId(): string {
  return randomId(16);
}

export type RoomCode = z.infer<typeof RoomCodeSchema>;
export type GuestToken = z.infer<typeof GuestTokenSchema>;
export type GuestId = z.infer<typeof GuestIdSchema>;
export type HostToken = z.infer<typeof HostTokenSchema>;
export type QueueItemId = z.infer<typeof QueueItemIdSchema>;
export type ActionId = z.infer<typeof ActionIdSchema>;

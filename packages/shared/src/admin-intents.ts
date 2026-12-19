// Host-only intents for running the party's screens and people: removing a TV,
// a guest or another host, turning the PIN off, announcements and last call.
import { z } from "zod";
import {
  ActionIdSchema,
  GuestIdSchema,
  HostIdSchema,
  TvIdSchema,
} from "./ids.ts";
import { ANNOUNCEMENT_RULES } from "./snapshot.ts";

/**
 * Disconnects a TV (not the sender's own screen). It shows "disconnected by the
 * host" until someone reconnects it there. A main TV hands over to a mirror at once.
 */
export const KickTvSchema = z.object({
  actionId: ActionIdSchema,
  tvId: TvIdSchema,
});

/** Shows that TV's number in large type for a few seconds, to tell TVs apart. */
export const IdentifyTvSchema = z.object({
  actionId: ActionIdSchema,
  tvId: TvIdSchema,
});

/** Takes host rights from one device, or with hostId null from every other one. */
export const RevokeHostSchema = z.object({
  actionId: ActionIdSchema,
  hostId: HostIdSchema.nullable(),
});

/**
 * Off: TV and admin screens get host rights as they join and unlock needs no PIN.
 * Back on: every other host device loses its rights. Needs a PIN to be set.
 */
export const SetPinRequiredSchema = z.object({
  actionId: ActionIdSchema,
  required: z.boolean(),
});

/** A message on every TV for a few seconds. Empty text takes it down. */
export const AnnounceSchema = z.object({
  actionId: ActionIdSchema,
  text: z.string().trim().max(ANNOUNCEMENT_RULES.maxLength),
});

/** Last call: while locked, guests' add-song is refused with QUEUE_LOCKED. */
export const SetQueueLockedSchema = z.object({
  actionId: ActionIdSchema,
  locked: z.boolean(),
});

/**
 * Removes a guest: their waiting songs and requests go, their phone shows "removed"
 * and forgets them, and their token stops working. History keeps them.
 */
export const KickGuestSchema = z.object({
  actionId: ActionIdSchema,
  guestId: GuestIdSchema,
});

/** Server -> one TV, after identify-tv. */
export const IdentifyEventSchema = z.object({
  number: z.number().int().positive(),
});

export type KickTv = z.infer<typeof KickTvSchema>;
export type RevokeHost = z.infer<typeof RevokeHostSchema>;
export type Announce = z.infer<typeof AnnounceSchema>;
export type IdentifyEvent = z.infer<typeof IdentifyEventSchema>;

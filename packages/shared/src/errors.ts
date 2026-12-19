import { z } from "zod";

/** Every code a server reply can carry. Const object, not an enum: Node strips only erasable syntax. */
export const ERROR_CODES = {
  INVALID_PAYLOAD: "INVALID_PAYLOAD",
  CONTRACT_MISMATCH: "CONTRACT_MISMATCH",
  BAD_ROOM_CODE: "BAD_ROOM_CODE",
  NOT_JOINED: "NOT_JOINED",
  INVALID_NAME: "INVALID_NAME",
  UNKNOWN_GUEST: "UNKNOWN_GUEST",
  TRACK_NOT_FOUND: "TRACK_NOT_FOUND",
  SONG_LIMIT_REACHED: "SONG_LIMIT_REACHED",
  ITEM_NOT_FOUND: "ITEM_NOT_FOUND",
  NOT_YOUR_SONG: "NOT_YOUR_SONG",
  ALREADY_ON_STAGE: "ALREADY_ON_STAGE",
  NOT_HOST: "NOT_HOST",
  PIN_NOT_SET: "PIN_NOT_SET",
  PIN_ALREADY_SET: "PIN_ALREADY_SET",
  BAD_PIN: "BAD_PIN",
  RATE_LIMITED: "RATE_LIMITED",
  INVALID_PHASE: "INVALID_PHASE",
  VOTING_CLOSED: "VOTING_CLOSED",
  ALREADY_VOTED: "ALREADY_VOTED",
  CANNOT_VOTE_OWN_SONG: "CANNOT_VOTE_OWN_SONG",
  NOT_MAIN_TV: "NOT_MAIN_TV",
  TV_NOT_FOUND: "TV_NOT_FOUND",
  HOST_NOT_FOUND: "HOST_NOT_FOUND",
  QUEUE_LOCKED: "QUEUE_LOCKED",
  INTERNAL: "INTERNAL",
} as const;

export type ErrorCode = (typeof ERROR_CODES)[keyof typeof ERROR_CODES];

export const ErrorCodeSchema = z.enum(
  Object.values(ERROR_CODES) as [ErrorCode, ...ErrorCode[]]
);

/** Reply to every client action (Socket.IO acknowledgement callback). */
export const AckErrorSchema = z.object({
  ok: z.literal(false),
  code: ErrorCodeSchema,
  message: z.string(),
});
export type AckError = z.infer<typeof AckErrorSchema>;
export type AckOk<T> = { ok: true; data: T };
export type Ack<T> = AckOk<T> | AckError;

export function ackSchema<T extends z.ZodType>(data: T) {
  return z.discriminatedUnion("ok", [
    z.object({ ok: z.literal(true), data }),
    AckErrorSchema,
  ]);
}

/**
 * Failures a retry might not repeat: waiting, joining or unlocking can change them.
 * The server never remembers these for an actionId, and a client keeps the same
 * actionId when it retries after one (or after no answer at all).
 */
export const RETRYABLE_ERROR_CODES: ReadonlySet<ErrorCode> = new Set([
  ERROR_CODES.RATE_LIMITED,
  ERROR_CODES.INTERNAL,
  ERROR_CODES.NOT_JOINED,
  ERROR_CODES.NOT_HOST,
  ERROR_CODES.CONTRACT_MISMATCH,
]);

/** A reply the server remembers for its actionId: a success or a lasting failure. */
export function isFinalReply(reply: Ack<unknown>): boolean {
  return reply.ok || !RETRYABLE_ERROR_CODES.has(reply.code);
}

export function ok<T>(data: T): AckOk<T> {
  return { ok: true, data };
}

export function fail(code: ErrorCode, message: string): AckError {
  return { ok: false, code, message };
}

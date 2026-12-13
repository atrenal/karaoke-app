// How PartyConnection reads replies: what counts as an ack, the stand-in for no
// answer, and which join failures send a phone back to the join form.
import { ERROR_CODES, fail } from "@karaoke/shared";

export const NO_ANSWER = fail(
  ERROR_CODES.INTERNAL,
  "The party server didn't answer. Check your connection and try again"
);

export /** Join failures that send a phone back to the join form, and what to forget. */
const SETUP_FAILURES: Partial<Record<string, "roomCode" | "guestToken">> = {
  [ERROR_CODES.BAD_ROOM_CODE]: "roomCode",
  [ERROR_CODES.UNKNOWN_GUEST]: "guestToken",
  [ERROR_CODES.INVALID_NAME]: undefined,
  [ERROR_CODES.INVALID_PAYLOAD]: undefined,
};

export function isAck(reply: unknown): boolean {
  return (
    typeof reply === "object" &&
    reply !== null &&
    typeof (reply as { ok?: unknown }).ok === "boolean"
  );
}

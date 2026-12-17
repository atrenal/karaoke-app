// Host command: which TV is the main one (the one with sound, which reports playback).
import { ERROR_CODES, fail, ok, type Ack, type Screen } from "@karaoke/shared";
import { autoplayResume } from "./autoplay.ts";
import type { Room } from "./core.ts";

/**
 * Without tvId the sending TV becomes main; with it, the TV it names does, from any
 * host screen. Host rights are checked by the gateway.
 */
export function tvClaim(
  room: Room,
  sender: { clientId: string; screen: Screen | null },
  tvId: string | undefined
): Ack<null> {
  const target = tvId === undefined ? ownTv(sender) : room.tv.clientOf(tvId);
  if (target === null) {
    return tvId === undefined
      ? fail(ERROR_CODES.INVALID_PAYLOAD, "Only a TV can become the main TV")
      : fail(ERROR_CODES.TV_NOT_FOUND, "That TV isn't connected any more");
  }
  room.tv.claim(target);
  autoplayResume(room);
  return ok(null);
}

function ownTv(sender: {
  clientId: string;
  screen: Screen | null;
}): string | null {
  return sender.screen === "tv" ? sender.clientId : null;
}

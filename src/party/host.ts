// Host rights from the client side: unlock (or set the first PIN), then rejoin with
// the host token so the next snapshot carries host rights.
import {
  CLIENT_EVENTS,
  type Ack,
  type HostUnlockResult,
  type Playback,
} from "@karaoke/shared";
import type { PartyConnection } from "./connection";

export async function unlockHost(
  connection: PartyConnection,
  pin: string | null,
  pinSet: boolean
): Promise<Ack<HostUnlockResult>> {
  // No PIN: the host turned it off, and unlock needs none.
  const reply = await connection.call<HostUnlockResult>(
    pinSet ? CLIENT_EVENTS.hostUnlock : CLIENT_EVENTS.setPin,
    pin === null ? {} : { pin }
  );
  if (reply.ok) await connection.becomeHost(reply.data.hostToken);
  return reply;
}

type PlaybackCommand = Playback extends infer P
  ? P extends { actionId: string }
    ? Omit<P, "actionId">
    : never
  : never;

export function sendPlayback(
  connection: PartyConnection,
  command: PlaybackCommand
): Promise<Ack<null>> {
  return connection.act<null>(CLIENT_EVENTS.playback, command);
}

export function hostSkip(connection: PartyConnection): Promise<Ack<null>> {
  return connection.act<null>(CLIENT_EVENTS.skip);
}

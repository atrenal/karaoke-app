// What a screen sends to join. Every screen joins with the room code; a TV or admin
// screen without one can join on its host token alone; with neither, or a phone
// with no guest token and no name yet, there is nothing to send and the screen
// shows its setup form.
import { CONTRACT_VERSION, type Screen } from "@karaoke/shared";
import type { PartyStore } from "./storage";

export type Profile = { name: string; avatarEmoji?: string };

export type JoinPayload = {
  contractVersion: number;
  screen: Screen;
  roomCode?: string;
  hostToken?: string;
  guestToken?: string;
} & Partial<Profile>;

export function joinPayload(
  screen: Screen,
  store: PartyStore,
  profile: Profile | null
): JoinPayload | null {
  const hostToken = store.hostToken.get() ?? undefined;
  const roomCode = store.roomCode.get() ?? undefined;
  const base = { contractVersion: CONTRACT_VERSION, screen, hostToken };
  if (screen !== "phone") {
    return roomCode || hostToken ? { ...base, roomCode } : null;
  }
  const guestToken = store.guestToken.get() ?? undefined;
  if (!roomCode || (!guestToken && !profile)) return null;
  return guestToken
    ? { ...base, roomCode, guestToken }
    : { ...base, roomCode, ...profile };
}

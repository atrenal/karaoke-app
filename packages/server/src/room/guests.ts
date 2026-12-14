// Guest registration, resume, profile edits and presence.
import {
  ERROR_CODES,
  colorForIndex,
  fail,
  normalizeAvatar,
  ok,
  randomId,
  type Ack,
} from "@karaoke/shared";
import { hashToken, newToken } from "../auth/secrets.ts";
import type { Room } from "./core.ts";
import type { GuestRecord } from "./types.ts";

export type GuestJoin = {
  guestToken?: string;
  name?: string;
  avatarEmoji?: string;
};

export type GuestJoinResult = {
  guest: GuestRecord;
  /** Only for a newly registered guest. */
  guestToken: string | null;
};

export function findByToken(
  room: Room,
  token: string
): GuestRecord | undefined {
  const hash = hashToken(token);
  for (const guest of room.state.guests.values()) {
    if (guest.tokenHash === hash) return guest;
  }
  return undefined;
}

/** Resume with a known token; otherwise register, which needs a name. */
export function joinGuest(room: Room, join: GuestJoin): Ack<GuestJoinResult> {
  const known = join.guestToken
    ? findByToken(room, join.guestToken)
    : undefined;
  if (known) {
    touchGuest(room, known);
    return ok({ guest: known, guestToken: null });
  }
  if (!join.name) {
    return join.guestToken
      ? fail(
          ERROR_CODES.UNKNOWN_GUEST,
          "We don't recognise this phone. Pick a name to join"
        )
      : fail(ERROR_CODES.INVALID_NAME, "Pick a name to join");
  }
  const guestToken = newToken();
  const now = room.now();
  const guest: GuestRecord = {
    id: `g_${randomId(12)}`,
    tokenHash: hashToken(guestToken),
    name: join.name,
    avatarEmoji: normalizeAvatar(join.avatarEmoji),
    color: colorForIndex(room.state.guests.size),
    joinedAt: now,
    lastSeenAt: now,
  };
  room.state.guests.set(guest.id, guest);
  room.deps.store.saveGuest(guest);
  room.changed();
  return ok({ guest, guestToken });
}

export function touchGuest(room: Room, guest: GuestRecord): void {
  guest.lastSeenAt = room.now();
  room.deps.store.saveGuest(guest);
}

/** Renames also update the guest's queued songs, so the TV shows the new name. */
export function updateProfile(
  room: Room,
  guestId: string,
  patch: { name?: string; avatarEmoji?: string }
): Ack<null> {
  const guest = room.state.guests.get(guestId);
  if (!guest) return fail(ERROR_CODES.NOT_JOINED, "Join the party first");
  if (patch.name !== undefined) guest.name = patch.name;
  if (patch.avatarEmoji !== undefined) {
    guest.avatarEmoji = normalizeAvatar(patch.avatarEmoji);
  }
  touchGuest(room, guest);
  const singer = {
    name: guest.name,
    avatarEmoji: guest.avatarEmoji,
    color: guest.color,
  };
  room.saveQueue(
    room.state.queue.map(i => (i.guestId === guestId ? { ...i, singer } : i))
  );
  room.changed();
  return ok(null);
}

/** Counts open sockets per guest; online changes trigger a snapshot. */
export function guestConnected(room: Room, guestId: string): void {
  const count = room.presence.get(guestId) ?? 0;
  room.presence.set(guestId, count + 1);
  if (count === 0) room.changed();
}

export function guestDisconnected(room: Room, guestId: string): void {
  const count = (room.presence.get(guestId) ?? 1) - 1;
  if (count > 0) {
    room.presence.set(guestId, count);
    return;
  }
  room.presence.delete(guestId);
  const guest = room.state.guests.get(guestId);
  if (guest) touchGuest(room, guest);
  room.changed();
}

export function isOnline(room: Room, guestId: string): boolean {
  return (room.presence.get(guestId) ?? 0) > 0;
}

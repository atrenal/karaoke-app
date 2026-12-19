// Host settings for the whole party: the gap between songs, and ending the party.
import {
  CROWD_BASELINE_START,
  ERROR_CODES,
  fail,
  ok,
  type Ack,
  type SetDurations,
} from "@karaoke/shared";
import { saveRequests } from "./approval.ts";
import { newRoomCode } from "./boot.ts";
import { holdForHost } from "./autoplay.ts";
import type { Room } from "./core.ts";
import { META_KEYS } from "./types.ts";

/**
 * Bumper and score lengths from the next phase on; the one running keeps its end
 * time. null goes back to the server default. Stored, so a restart keeps them.
 */
export function setDurations(
  room: Room,
  { bumperMs, scoreMs }: Pick<SetDurations, "bumperMs" | "scoreMs">
): Ack<null> {
  const { deps, state } = room;
  state.durations = {
    bumperMs: bumperMs ?? deps.bumperMs,
    scoreMs: scoreMs ?? deps.scoreMs,
  };
  deps.store.saveMeta(META_KEYS.bumperMs, String(bumperMs ?? ""));
  deps.store.saveMeta(META_KEYS.scoreMs, String(scoreMs ?? ""));
  room.changed();
  return ok(null);
}

/**
 * Stops playback, empties the queue and retires every guest (history keeps them).
 * The caller sends phones to the "party's over" screen. A room code pinned by
 * ROOM_CODE can't be replaced.
 */
export function endParty(
  room: Room,
  replaceCode: boolean
): Ack<{ roomCode: string }> {
  if (replaceCode && room.deps.roomCode) {
    return fail(
      ERROR_CODES.INVALID_PAYLOAD,
      "ROOM_CODE in the server settings pins the room code"
    );
  }
  const { state, deps } = room;
  room.scoredItem = null;
  state.lastScore = null;
  deps.store.saveMeta(META_KEYS.lastScore, "");
  // A new party learns how loud its crowd is from scratch.
  state.crowd = { ...CROWD_BASELINE_START };
  deps.store.saveMeta(META_KEYS.crowdBaseline, "");
  room.saveQueue([]);
  saveRequests(room, []);
  deps.store.retireGuests(room.now());
  state.guests.clear();
  room.presence.clear();
  room.votes.itemId = null;
  room.votes.voters.clear();
  room.dj.reset();
  // Last call and any announcement belong to this party.
  state.queueLocked = false;
  deps.store.saveMeta(META_KEYS.queueLocked, "false");
  state.announcement = null;
  if (replaceCode) {
    state.roomCode = newRoomCode();
    deps.store.saveMeta(META_KEYS.roomCode, state.roomCode);
  }
  // Videos the fallback fetched go with the party.
  deps.videos?.clear();
  holdForHost(room, false);
  room.setPhase({ phase: "lobby" });
  return ok({ roomCode: state.roomCode });
}

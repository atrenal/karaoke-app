// The room's starting state, from what load.ts read back. An interrupted song goes
// back to the front of the queue, unplayed, and the room opens "stopped": it plays
// on once a TV joins with autoplay on (autoplay.ts), or waits for the host with it
// off. With nothing queued it opens in the lobby.
import { ROOM_CODE_ALPHABET } from "@karaoke/shared";
import { randomInt } from "node:crypto";
import type { LoadedRoom } from "../store/load.ts";
import { META_KEYS, type RoomState, type RoomStore } from "./types.ts";

export function newRoomCode(): string {
  let code = "";
  for (let i = 0; i < 4; i++) {
    code += ROOM_CODE_ALPHABET[randomInt(ROOM_CODE_ALPHABET.length)];
  }
  return code;
}

export type Defaults = {
  roomCode: string | null;
  bumperMs: number;
  scoreMs: number;
};

export function bootState(
  store: RoomStore,
  loaded: LoadedRoom,
  now: number,
  defaults: Defaults
): RoomState {
  const pinnedRoomCode = defaults.roomCode;
  const { meta } = loaded;
  const roomCode = pinnedRoomCode ?? meta.roomCode ?? newRoomCode();
  const queue = loaded.queue.map(i => ({ ...i, status: "pending" as const }));
  store.atomic(() => {
    if (roomCode !== meta.roomCode)
      store.saveMeta(META_KEYS.roomCode, roomCode);
    // Also drops any rows load.ts refused, so they don't come back.
    store.saveQueue(queue);
  });
  return {
    roomCode,
    queue,
    guests: new Map(loaded.guests.map(g => [g.id, g])),
    requests: loaded.requests,
    approvalRequired: meta.approvalRequired,
    videoFallback: meta.videoFallback,
    keylessSearch: meta.keylessSearch,
    forceYtdlp: meta.forceYtdlp,
    videoCacheSongs: meta.videoCacheSongs,
    download: null,
    embedBackupItemId: null,
    autoplay: meta.autoplay,
    heldByHost: meta.heldByHost,
    autoDj: meta.autoDj,
    gapMusic: meta.gapMusic,
    soundboard: meta.soundboard,
    queueLocked: meta.queueLocked,
    announcement: null,
    songCatalog: meta.songCatalog,
    lastScore: meta.lastScore,
    crowd: meta.crowdBaseline,
    scoresVersion: meta.scoresVersion,
    durations: {
      bumperMs: meta.bumperMs ?? defaults.bumperMs,
      scoreMs: meta.scoreMs ?? defaults.scoreMs,
    },
    phase: {
      phase: queue.length > 0 ? "stopped" : "lobby",
      startedAt: now,
      endsAt: null,
      currentItemId: null,
      clock: null,
      volume: meta.volume,
      muted: meta.muted,
    },
  };
}

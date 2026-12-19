// Contract-valid snapshots and tracks for client tests. Every builder parses its
// result, so a fixture can't drift from the schema.
import {
  CONTRACT_VERSION,
  RoomSnapshotSchema,
  TrackSchema,
  type QueueItem,
  type RoomSnapshot,
  type Track,
} from "@karaoke/shared";

export const NOW = 1_700_000_000_000;

export function track(n: number, over: Partial<Track> = {}): Track {
  return TrackSchema.parse({
    id: `mock:t${n}`,
    source: "mock",
    sourceId: `t${n}`,
    title: `Song ${n}`,
    artist: n % 2 ? "Alpha Band" : "Beta Crew",
    durationSec: 90,
    kind: "audio",
    hasLyrics: true,
    ...over,
  });
}

export const ALICE = {
  id: "g_alice0001",
  name: "Alice",
  avatarEmoji: "🎤",
  color: "#ff0000",
  online: true,
} as const;
export const BOB = {
  id: "g_bob000001",
  name: "Bob",
  avatarEmoji: "🎸",
  color: "#00ff00",
  online: true,
} as const;

export function item(
  n: number,
  who: typeof ALICE | typeof BOB = ALICE,
  status: QueueItem["status"] = "pending"
): QueueItem {
  return {
    id: `q_item00000${n}`,
    track: track(n),
    guestId: who.id,
    singer: { name: who.name, avatarEmoji: who.avatarEmoji, color: who.color },
    addedAt: NOW - 60_000 + n,
    status,
  };
}

type SnapshotOver = Omit<Partial<RoomSnapshot>, "you" | "phase" | "rules"> & {
  you?: Partial<RoomSnapshot["you"]>;
  phase?: Partial<RoomSnapshot["phase"]>;
  rules?: Partial<RoomSnapshot["rules"]>;
};

export function snapshot(over: SnapshotOver = {}): RoomSnapshot {
  const { you, phase, rules, ...rest } = over;
  return RoomSnapshotSchema.parse({
    version: 1,
    serverNow: NOW,
    contractVersion: CONTRACT_VERSION,
    roomCode: "KRAZ",
    phase: {
      phase: "lobby",
      startedAt: NOW - 1000,
      endsAt: null,
      currentItemId: null,
      clock: null,
      volume: 1,
      muted: false,
      ...phase,
    },
    currentItem: null,
    queue: { scope: "full", items: [] },
    requests: [],
    guests: [ALICE, BOB],
    skipVote: null,
    lastScore: null,
    scoresVersion: 0,
    download: null,
    tvs: [],
    hosts: [],
    announcement: null,
    you: {
      guestId: null,
      screen: "tv",
      isHost: false,
      tvRole: "main",
      ...you,
    },
    durations: { bumperMs: 5000, scoreMs: 8000 },
    rules: {
      perSingerLimit: 3,
      comingSoonCount: 3,
      pinSet: false,
      pinRequired: true,
      queueLocked: false,
      approvalRequired: false,
      videoFallback: "unavailable",
      videoCacheBytes: 0,
      videoCacheSongs: 5,
      keylessSearch: "unavailable",
      forceYtdlp: "unavailable",
      autoplay: true,
      autoDj: true,
      soundboard: false,
      gapMusic: true,
      songCatalog: "unavailable",
      ...rules,
    },
    ...rest,
  });
}

/** A song on stage: playing from `positionSec` at NOW, or paused there. */
export function onStage(
  n: number,
  { positionSec = 10, paused = false } = {},
  over: SnapshotOver = {}
): RoomSnapshot {
  const current = item(n, ALICE, "on-stage");
  return snapshot({
    currentItem: current,
    ...over,
    phase: {
      phase: "song",
      startedAt: NOW - positionSec * 1000,
      endsAt: paused ? null : NOW + (90 - positionSec) * 1000,
      currentItemId: current.id,
      clock: {
        anchorServerMs: NOW,
        anchorPositionSec: positionSec,
        rate: paused ? 0 : 1,
      },
      ...over.phase,
    },
  });
}

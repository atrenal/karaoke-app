// The room: one in-memory state, written through to SQLite, driven by commands
// (other files in this folder) and by its own phase timers.
import {
  PARTY_RULES,
  ROOM_CODE_ALPHABET,
  completionFor,
  positionAt,
  songEndsAt,
  type Clock as PlaybackClock,
  type HistoryStatus,
  type PhaseState,
  type QueueItem,
  type Rating,
} from "@karaoke/shared";
import { randomInt } from "node:crypto";
import type { LoadedRoom } from "../store/repo.ts";
import { onStageItem, pendingItems } from "./queue-ops.ts";
import { rateSong } from "./scoring.ts";
import { TvRoles } from "./tv-roles.ts";
import {
  META_KEYS,
  type Clock,
  type RoomState,
  type RoomStore,
  type TrackResolver,
} from "./types.ts";

export type RoomDeps = {
  clock: Clock;
  store: RoomStore;
  resolveTrack: TrackResolver;
  perSingerLimit: number;
  bumperMs: number;
  scoreMs: number;
  graceMs: number;
};

const UNSCORED: ReadonlySet<HistoryStatus> = new Set([
  "host-skipped",
  "failed",
]);

export function newRoomCode(): string {
  let code = "";
  for (let i = 0; i < 4; i++) {
    code += ROOM_CODE_ALPHABET[randomInt(ROOM_CODE_ALPHABET.length)];
  }
  return code;
}

export class Room {
  readonly deps: RoomDeps;
  readonly state: RoomState;
  /** The finished song while the score phase shows it. Memory only. */
  scoredItem: QueueItem | null = null;
  readonly tv: TvRoles;
  readonly presence = new Map<string, number>();
  private readonly listeners = new Set<() => void>();
  private phaseTimer: unknown = null;

  constructor(deps: RoomDeps, loaded: LoadedRoom) {
    this.deps = deps;
    this.tv = new TvRoles({
      clock: deps.clock,
      graceMs: deps.graceMs,
      onOrphaned: () => this.pauseIfPlaying(),
      onChange: () => this.changed(),
    });
    const now = deps.clock.now();
    const meta = loaded.meta;
    let roomCode = meta.get(META_KEYS.roomCode);
    if (!roomCode) {
      roomCode = newRoomCode();
      deps.store.saveMeta(META_KEYS.roomCode, roomCode);
    }
    // Boot recovery: an interrupted song goes back to the front, unplayed.
    const queue = loaded.queue.map(i => ({ ...i, status: "pending" as const }));
    this.state = {
      roomCode,
      queue,
      guests: new Map(loaded.guests.map(g => [g.id, g])),
      lastScore: null,
      scoresVersion: Number(meta.get(META_KEYS.scoresVersion) ?? 0),
      phase: {
        phase: queue.length > 0 ? "stopped" : "lobby",
        startedAt: now,
        endsAt: null,
        currentItemId: null,
        clock: null,
        volume: Number(meta.get(META_KEYS.volume) ?? 1),
        muted: meta.get(META_KEYS.muted) === "true",
      },
    };
    deps.store.saveQueue(queue);
  }

  now(): number {
    return this.deps.clock.now();
  }

  onChange(listener: () => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  changed(): void {
    for (const listener of this.listeners) listener();
  }

  current(): QueueItem | null {
    return onStageItem(this.state.queue);
  }

  saveQueue(queue: QueueItem[]): void {
    this.state.queue = queue;
    this.deps.store.saveQueue(queue);
  }

  private setPhase(patch: Partial<PhaseState> & Pick<PhaseState, "phase">) {
    const { volume, muted } = this.state.phase;
    this.state.phase = {
      startedAt: this.now(),
      endsAt: null,
      currentItemId: null,
      clock: null,
      volume,
      muted,
      ...patch,
    };
    this.schedule();
    this.changed();
  }

  /** Next pending song gets its bumper, or the room goes back to the lobby. */
  startNext(): void {
    this.scoredItem = null;
    const next = pendingItems(this.state.queue)[0];
    if (!next) {
      this.setPhase({ phase: "lobby" });
      return;
    }
    const onStage = { ...next, status: "on-stage" as const };
    this.saveQueue([
      onStage,
      ...this.state.queue.filter(i => i.id !== next.id),
    ]);
    this.setPhase({
      phase: "bumper",
      currentItemId: next.id,
      endsAt: this.now() + this.deps.bumperMs,
    });
  }

  startSong(): void {
    const item = this.current();
    if (!item) return this.startNext();
    this.setPhase({ phase: "song", currentItemId: item.id });
    this.setClock({
      anchorServerMs: this.now(),
      anchorPositionSec: 0,
      rate: 1,
    });
  }

  /** Re-anchors the playback clock; the end time is always derived from it. */
  setClock(clock: PlaybackClock): void {
    const item = this.current();
    if (!item || this.state.phase.phase !== "song") return;
    this.state.phase = {
      ...this.state.phase,
      clock,
      endsAt: songEndsAt(clock, item.track.durationSec),
    };
    this.schedule();
    this.changed();
  }

  /** How much of the song on stage was sung, by the server clock. 0 before it starts. */
  private completion(item: QueueItem): number {
    const { phase, clock } = this.state.phase;
    if (phase !== "song" || !clock) return 0;
    const duration = item.track.durationSec;
    return completionFor(positionAt(clock, this.now(), duration), duration);
  }

  /** Removes the on-stage song and records it. Host skips and failures are not scored. */
  finishCurrent(status: HistoryStatus): void {
    const item = this.current();
    if (!item) return;
    const rating = UNSCORED.has(status)
      ? null
      : rateSong(item.id, this.completion(item), 0, status === "vote-skipped");
    this.record(item, status, rating);
    if (!rating) return this.startNext();
    this.scoredItem = item;
    this.state.lastScore = {
      queueItemId: item.id,
      guestId: item.guestId,
      title: item.track.title,
      rating,
    };
    this.state.scoresVersion += 1;
    this.deps.store.saveMeta(
      META_KEYS.scoresVersion,
      String(this.state.scoresVersion)
    );
    this.setPhase({
      phase: "score",
      currentItemId: item.id,
      endsAt: this.now() + this.deps.scoreMs,
    });
  }

  /** Writes the history row and takes the item out of the queue. */
  private record(
    item: QueueItem,
    status: HistoryStatus,
    rating: Rating | null
  ) {
    this.deps.store.appendHistory({
      queueItemId: item.id,
      track: item.track,
      guestId: item.guestId,
      singer: item.singer,
      endedAt: this.now(),
      status,
      rating,
      cheers: 0,
    });
    this.saveQueue(this.state.queue.filter(i => i.id !== item.id));
  }

  /** Host skip of the song waiting at the front while stopped. Stays stopped. */
  dropFront(): boolean {
    const [first] = this.state.queue;
    if (!first) return false;
    this.record(first, "host-skipped", null);
    if (this.state.queue.length === 0) this.startNext();
    else this.changed();
    return true;
  }

  /** Host stop: the song on stage goes back to the front, unplayed. */
  stop(): void {
    this.scoredItem = null;
    this.saveQueue(
      this.state.queue.map(i => ({ ...i, status: "pending" as const }))
    );
    this.setPhase({ phase: "stopped" });
  }

  private deadline(): number | null {
    const { phase, endsAt } = this.state.phase;
    if (phase !== "song" || endsAt === null) return endsAt;
    const mock = this.current()?.track.source === "mock";
    return mock ? endsAt : endsAt + PARTY_RULES.endFallbackSec * 1000;
  }

  private schedule(): void {
    if (this.phaseTimer !== null) this.deps.clock.clearTimeout(this.phaseTimer);
    this.phaseTimer = null;
    const at = this.deadline();
    if (at === null) return;
    const delay = Math.max(0, at - this.now());
    this.phaseTimer = this.deps.clock.setTimeout(
      () => this.onDeadline(),
      delay
    );
  }

  private onDeadline(): void {
    this.phaseTimer = null;
    const phase = this.state.phase.phase;
    if (phase === "bumper") this.startSong();
    else if (phase === "song") this.finishCurrent("completed");
    else if (phase === "score") this.startNext();
  }

  pauseIfPlaying(): boolean {
    const { phase, clock } = this.state.phase;
    const item = this.current();
    if (phase !== "song" || !clock || clock.rate === 0 || !item) return false;
    const now = this.now();
    this.setClock({
      anchorServerMs: now,
      anchorPositionSec: positionAt(clock, now, item.track.durationSec),
      rate: 0,
    });
    return true;
  }

  /** Stops timers. For tests and shutdown. */
  dispose(): void {
    if (this.phaseTimer !== null) this.deps.clock.clearTimeout(this.phaseTimer);
    this.tv.dispose();
    this.phaseTimer = null;
    this.listeners.clear();
  }
}

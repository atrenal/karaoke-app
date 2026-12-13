// The room: one in-memory state, written through to SQLite, driven by commands
// (other files in this folder) and by its own phase timers.
import {
  PARTY_RULES,
  positionAt,
  songEndsAt,
  type Clock as PlaybackClock,
  type HistoryStatus,
  type PhaseState,
  type QueueItem,
} from "@karaoke/shared";
import type { LoadedRoom } from "../store/load.ts";
import { bootState } from "./boot.ts";
import { dropFront, finishCurrent } from "./finish.ts";
import { onStageItem, pendingItems } from "./queue-ops.ts";
import { TvRoles } from "./tv-roles.ts";
import {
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
  /** From ROOM_CODE: replaces the stored room code. */
  roomCode?: string | null;
};

export { newRoomCode } from "./boot.ts";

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
    this.state = bootState(
      deps.store,
      loaded,
      deps.clock.now(),
      deps.roomCode ?? null
    );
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

  /** Starts a phase and reschedules its timer. For this folder only. */
  setPhase(patch: Partial<PhaseState> & Pick<PhaseState, "phase">) {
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

  /** Records the song on stage and moves on (finish.ts). */
  finishCurrent(status: HistoryStatus): void {
    finishCurrent(this, status);
  }

  /** Host skip of the song waiting at the front while stopped (finish.ts). */
  dropFront(): boolean {
    return dropFront(this);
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
      () => this.deps.store.atomic(() => this.onDeadline()),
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

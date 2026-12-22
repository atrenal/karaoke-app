// The room: one in-memory state, written through to SQLite, driven by commands
// (other files in this folder) and by its own phase timers.
import {
  PARTY_RULES,
  positionAt,
  songEndsAt,
  type CheerTick,
  type Clock as PlaybackClock,
  type HistoryStatus,
  type PhaseState,
  type QueueItem,
  type Track,
} from "@karaoke/shared";
import type { LoadedRoom } from "../store/load.ts";
import { DjMemory, playRelated } from "./auto-dj.ts";
import { autoplayResume, holdForHost } from "./autoplay.ts";
import { bootState } from "./boot.ts";
import { fetchIfForced } from "./fallback.ts";
import { bumperDeadline, prefetchNext, trimCache } from "./prefetch.ts";
import { dropFront, finishCurrent } from "./finish.ts";
import { onStageItem, pendingItems } from "./queue-ops.ts";
import { Cheering } from "./cheering.ts";
import { ShoutOuts } from "./shout-outs.ts";
import { Soundboard } from "./soundboard.ts";
import { TvRoles } from "./tv-roles.ts";
import {
  VOTE_CHECK_MS,
  checkVoteSkip,
  skipVoteView,
  type SkipVotes,
} from "./vote-skip.ts";
import type { RoomDeps, RoomState } from "./types.ts";

export { newRoomCode } from "./boot.ts";

export class Room {
  readonly deps: RoomDeps;
  readonly state: RoomState;
  /** The finished song while the score phase shows it. Memory only. */
  scoredItem: QueueItem | null = null;
  readonly tv: TvRoles;
  readonly presence = new Map<string, number>();
  /** Skip votes for the song on stage. Memory only: a restart stops the song anyway. */
  readonly votes: SkipVotes = { itemId: null, voters: new Set() };
  readonly cheering: Cheering;
  readonly soundboard: Soundboard;
  readonly shoutOuts = new ShoutOuts();
  readonly dj = new DjMemory();
  private readonly listeners = new Set<() => void>();
  private readonly tickListeners = new Set<(tick: CheerTick) => void>();
  /**
   * Until then the main TV says its video is still inside its length (an ad may
   * have played first), so a YouTube song isn't ended under it. Memory only.
   */
  tvPlayingUntil = 0;
  /** When the host last moved the clock (seek, restart, play). Memory only. */
  hostClockAt = -Infinity;
  private phaseTimer: unknown = null;
  private voteTimer: unknown = null;
  private votesNeededSeen: number | null = null;

  constructor(deps: RoomDeps, loaded: LoadedRoom) {
    this.deps = deps;
    this.tv = new TvRoles({
      clock: deps.clock,
      graceMs: deps.graceMs,
      onOrphaned: () => this.pauseIfPlaying(),
      // A stopped party plays on once a promoted mirror can show it.
      onPromoted: () => {
        if (!autoplayResume(this)) this.changed();
      },
      onChange: () => this.changed(),
    });
    this.cheering = new Cheering({
      clock: deps.clock,
      stage: () => {
        const item = this.state.phase.phase === "song" ? this.current() : null;
        return {
          itemId: item?.id ?? null,
          singerId: item?.guestId ?? null,
          playing: this.state.phase.clock?.rate === 1,
        };
      },
      emit: tick => {
        for (const listener of this.tickListeners) listener(tick);
      },
    });
    this.soundboard = new Soundboard(deps.clock);
    this.soundboard.onSound(e => this.cheering.soundPlayed(e.guestId));
    this.state = bootState(deps.store, loaded, deps.clock.now(), {
      roomCode: deps.roomCode ?? null,
      bumperMs: deps.bumperMs,
      scoreMs: deps.scoreMs,
    });
    // The next song's video downloads while this one plays (yt-dlp first).
    this.onChange(() => prefetchNext(this));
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

  /** cheer-tick stream, outside the snapshot. */
  onCheerTick(listener: (tick: CheerTick) => void): () => void {
    this.tickListeners.add(listener);
    return () => this.tickListeners.delete(listener);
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
    this.state.download = null;
    holdForHost(this, false);
    const next = pendingItems(this.state.queue)[0];
    if (!next) {
      this.setPhase({ phase: "lobby" });
      void playRelated(this);
      return;
    }
    const onStage = { ...next, status: "on-stage" as const };
    this.saveQueue([
      onStage,
      ...this.state.queue.filter(i => i.id !== next.id),
    ]);
    if (this.state.durations.bumperMs === 0) return this.startSong();
    this.setPhase({
      phase: "bumper",
      currentItemId: next.id,
      endsAt: this.now() + this.state.durations.bumperMs,
    });
    fetchIfForced(this, onStage);
    trimCache(this);
  }

  startSong(): void {
    const item = this.current();
    if (!item) return this.startNext();
    this.votes.itemId = item.id;
    this.votes.voters.clear();
    this.votesNeededSeen = null;
    this.cheering.startSong(item.id);
    this.tvPlayingUntil = 0;
    this.setPhase({ phase: "song", currentItemId: item.id });
    this.scheduleVoteCheck();
    this.setClock({
      anchorServerMs: this.now(),
      anchorPositionSec: 0,
      rate: 1,
    });
    fetchIfForced(this, item);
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
    holdForHost(this, true);
    this.saveQueue(
      this.state.queue.map(i => ({ ...i, status: "pending" as const }))
    );
    this.setPhase({ phase: "stopped" });
  }

  /**
   * During a song, re-checks the skip quorum as guests age out of the eligible
   * set, and pushes a snapshot when the number of votes needed changes.
   */
  private scheduleVoteCheck(): void {
    if (this.voteTimer !== null) this.deps.clock.clearTimeout(this.voteTimer);
    this.voteTimer = this.deps.clock.setTimeout(() => {
      this.voteTimer = null;
      if (this.state.phase.phase !== "song") return;
      const skipped = this.deps.store.atomic(() => checkVoteSkip(this));
      if (skipped) return;
      const needed = skipVoteView(this, null)?.needed ?? null;
      if (needed !== this.votesNeededSeen) {
        this.votesNeededSeen = needed;
        this.changed();
      }
      this.scheduleVoteCheck();
    }, VOTE_CHECK_MS);
  }

  private deadline(): number | null {
    const { phase, endsAt } = this.state.phase;
    if (phase === "bumper") return bumperDeadline(this);
    if (phase !== "song" || endsAt === null) return endsAt;
    const mock = this.current()?.track.source === "mock";
    if (mock) return endsAt;
    return Math.max(
      endsAt + PARTY_RULES.endFallbackSec * 1000,
      this.tvPlayingUntil
    );
  }

  /** Re-arms the phase timer from the current deadline. */
  schedule(): void {
    if (this.phaseTimer !== null) this.deps.clock.clearTimeout(this.phaseTimer);
    this.phaseTimer = null;
    const at = this.deadline();
    if (at === null) return;
    // The TV's countdown follows the bumper's real end (prefetch.ts).
    if (this.state.phase.phase === "bumper") this.state.phase.endsAt = at;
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
    if (this.voteTimer !== null) this.deps.clock.clearTimeout(this.voteTimer);
    this.voteTimer = null;
    this.cheering.dispose();
    this.soundboard.dispose();
    this.tickListeners.clear();
    this.tv.dispose();
    this.phaseTimer = null;
    this.listeners.clear();
  }
}

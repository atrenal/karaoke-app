// The client side of the party contract: join, versioned snapshots, acks, clock
// sync and the contract-version reload guard. Framework-free so it can be tested
// with a fake socket; React reads it through useParty.
import {
  CLIENT_EVENTS,
  RoomSnapshotSchema,
  SERVER_EVENTS,
  type Ack,
  type CheerEmoji,
  type ShoutOut,
  type Sound,
  type ClientEvent,
  type JoinResult,
  type RoomSnapshot,
  type Screen,
} from "@karaoke/shared";
import { joinPayload, type Profile } from "./join-payload";
import {
  CheerTicks,
  IdentifyEvents,
  ShoutOutEvents,
  SoundEvents,
} from "./cheer-ticks";
import { ClockSync } from "./clock-sample";
import { PendingIntents } from "./pending-intents";
import { NO_ANSWER, afterJoinFailure, isAck } from "./replies";
import type { PartyStore } from "./storage";
import {
  INITIAL_PARTY_STATE,
  type PartyEnv,
  type PartySocket,
  type PartyState,
} from "./types";

export type { PartyEnv, PartySocket, PartyState, PartyStatus } from "./types";

export const ACK_TIMEOUT_MS = 8_000;
export { SYNC_EVERY_MS } from "./clock-sample";
const RESYNC_TRIES = 3;
export const OUT_OF_SYNC = "Lost track of the party. Trying to catch up";
export class PartyConnection {
  private readonly socket: PartySocket;
  private readonly screen: Screen;
  private readonly store: PartyStore;
  private readonly env: PartyEnv;
  private state: PartyState;
  private readonly listeners = new Set<(state: PartyState) => void>();
  private readonly sync: ClockSync;
  private profile: Profile | null = null;
  private sentHostToken = false;
  private sentRoomCode = false;
  /** Bumped by every join and disconnect; an older join stops at its next await. */
  private joinGeneration = 0;
  /** A baseline snapshot is owed: the last resync failed or a snapshot didn't parse. */
  private needsResync = false;
  private staleSnapshot = true; // held snapshot is from an earlier connection
  private readonly intents: PendingIntents;
  readonly ticks = new CheerTicks();
  readonly sounds = new SoundEvents();
  readonly shoutOuts = new ShoutOutEvents();
  readonly identify = new IdentifyEvents();
  private readonly handlers: [string, (...args: unknown[]) => void][];

  constructor(
    socket: PartySocket,
    screen: Screen,
    store: PartyStore,
    env: PartyEnv
  ) {
    this.socket = socket;
    this.screen = screen;
    this.store = store;
    this.env = env;
    this.intents = new PendingIntents(env.now);
    this.state = INITIAL_PARTY_STATE;
    this.sync = new ClockSync({
      env,
      timeSync: payload => this.call(CLIENT_EVENTS.timeSync, payload),
      onOffset: offsetMs => this.update({ offsetMs }),
      onTick: () => {
        if (this.needsResync) void this.resync();
      },
    });
    this.handlers = [
      ["connect", () => void this.onConnect()],
      ["disconnect", () => this.onDisconnect()],
      [SERVER_EVENTS.snapshot, (raw: unknown) => this.onSnapshot(raw, false)],
      [SERVER_EVENTS.error, (e: unknown) => this.onServerError(e)],
      [SERVER_EVENTS.cheerTick, (raw: unknown) => this.ticks.receive(raw)],
      [SERVER_EVENTS.sound, (raw: unknown) => this.sounds.receive(raw)],
      [SERVER_EVENTS.shoutOut, (raw: unknown) => this.shoutOuts.receive(raw)],
      [SERVER_EVENTS.partyEnded, () => this.onUnjoined("ended")],
      [SERVER_EVENTS.removed, () => this.onUnjoined("removed")],
      [SERVER_EVENTS.identify, (raw: unknown) => this.identify.receive(raw)],
    ];
  }

  start(): void {
    for (const [event, fn] of this.handlers) this.socket.on(event, fn);
    if (this.socket.connected) void this.onConnect();
  }

  stop(): void {
    for (const [event, fn] of this.handlers) this.socket.off(event, fn);
    this.sync.stop();
    this.listeners.clear();
  }

  getState = (): PartyState => this.state;

  subscribe = (listener: (state: PartyState) => void): (() => void) => {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  };

  private update(patch: Partial<PartyState>): void {
    this.state = { ...this.state, ...patch };
    for (const listener of this.listeners) listener(this.state);
  }

  /** The room code last joined or linked to, for the join form. */
  storedRoomCode = (): string | null => this.store.roomCode.get();

  dismissNotice = () => this.update({ notice: null });

  /** Server time now, by this client's clock estimate. */
  serverNow = (): number => this.env.now() + this.state.offsetMs;

  /** Emits with an ack. A dropped connection or a silent server becomes NO_ANSWER. */
  call<T>(event: ClientEvent, payload: unknown = {}): Promise<Ack<T>> {
    return new Promise(resolve => {
      this.socket
        .timeout(ACK_TIMEOUT_MS)
        .emit(event, payload, (error, reply) =>
          resolve(error || !isAck(reply) ? NO_ANSWER : (reply as Ack<T>))
        );
    });
  }

  /**
   * A mutating intent, with an actionId. Until the server gives a final answer, the
   * same intent keeps the same actionId, so a retry after a lost ack can't apply twice.
   */
  async act<T>(event: ClientEvent, payload: object = {}): Promise<Ack<T>> {
    const { key, actionId } = this.intents.idFor(event, payload);
    const reply = await this.call<T>(event, { ...payload, actionId });
    this.intents.settle(key, reply);
    return reply;
  }

  /** Lossy events (cheers, sounds, shout-outs) go out only while joined, with no ack. */
  cheer = (counts: Partial<Record<CheerEmoji, number>>) =>
    this.lossy(CLIENT_EVENTS.cheer, { counts });
  playSound = (sound: Sound) => this.lossy(CLIENT_EVENTS.playSound, { sound });
  shoutOut = (shout: ShoutOut) => this.lossy(CLIENT_EVENTS.shoutOut, { shout });
  private lossy(event: ClientEvent, payload: object): void {
    if (this.state.status === "joined") this.socket.emit(event, payload);
  }

  /** TV and admin setup: remembers the typed room code and joins with it. */
  enterRoomCode(roomCode: string): void {
    this.store.roomCode.set(roomCode);
    this.update({ setupError: null });
    if (this.socket.connected) void this.join();
  }

  /** Phone join form: remembers the room code and joins as a new guest. */
  register(name: string, roomCode: string, avatarEmoji?: string): void {
    this.store.roomCode.set(roomCode);
    this.profile = { name, avatarEmoji };
    this.update({ setupError: null });
    if (this.socket.connected) void this.join();
  }

  /** After "party's over": back to the join form for the next party. */
  startOver = () => this.update({ status: "needs-setup", setupError: null });

  /** A TV the host removed joins again, when someone there asks it to. */
  rejoin = () => void this.join();

  /** Stores a host token from host-unlock or set-pin and rejoins with it. */
  async becomeHost(hostToken: string): Promise<void> {
    this.store.hostToken.set(hostToken);
    await this.join();
  }

  private async onConnect(): Promise<void> {
    this.update({ connected: true });
    await this.join();
  }

  private onDisconnect(): void {
    this.joinGeneration++;
    // A restarted server counts its streams from 1 again.
    for (const s of [this.ticks, this.sounds, this.shoutOuts]) s.reset();
    this.staleSnapshot = true;
    this.sync.stop();
    this.update({ connected: false, status: "connecting" });
  }

  private joinPayload(): object | null {
    const payload = joinPayload(this.screen, this.store, this.profile);
    this.sentHostToken = payload?.hostToken !== undefined;
    this.sentRoomCode = payload?.roomCode !== undefined;
    return payload;
  }

  /**
   * Connect, the join form and becoming host can each start a join. Only the latest
   * one may change state: an older one whose reply lands late stops there.
   */
  private async join(): Promise<void> {
    const generation = ++this.joinGeneration;
    const current = () => generation === this.joinGeneration;
    const payload = this.joinPayload();
    if (!payload) {
      this.update({ status: "needs-setup" });
      return;
    }
    this.update({ status: "joining" });
    const reply = await this.call<JoinResult>(CLIENT_EVENTS.join, payload);
    if (!current()) return;
    if (!reply.ok) {
      const next = await afterJoinFailure(
        this.store,
        this.env,
        reply,
        this.sentRoomCode
      );
      if (next && current()) this.update(next);
      return;
    }
    if (reply.data.guestToken) this.store.guestToken.set(reply.data.guestToken);
    if (reply.data.hostToken) this.store.hostToken.set(reply.data.hostToken);
    this.profile = null;
    this.update({ status: "joined", setupError: null });
    await this.resync(current);
    if (current()) this.sync.start();
  }

  /**
   * Takes the snapshot in the ack as the new baseline, whatever its version. Tries a
   * few times; if none lands, shows a notice and the next clock sync tries again.
   */
  async resync(current: () => boolean = () => true): Promise<void> {
    for (let i = 0; i < RESYNC_TRIES; i++) {
      const reply = await this.call<RoomSnapshot>(CLIENT_EVENTS.resync);
      if (!current()) return;
      if (reply.ok && this.onSnapshot(reply.data, true)) {
        if (this.state.notice === OUT_OF_SYNC) this.update({ notice: null });
        this.needsResync = false;
        return;
      }
    }
    this.needsResync = true;
    this.update({ notice: OUT_OF_SYNC });
  }

  /** Applies a snapshot; false if it doesn't parse. A bad push asks for a baseline. */
  private onSnapshot(raw: unknown, baseline: boolean): boolean {
    const parsed = RoomSnapshotSchema.safeParse(raw);
    if (!parsed.success) {
      console.warn("[party] snapshot refused", parsed.error.issues.slice(0, 3));
      if (!baseline && !this.needsResync) {
        this.needsResync = true;
        void this.resync();
      }
      return false;
    }
    const next = parsed.data;
    const current = this.state.snapshot;
    // On one connection a push can overtake the resync ack: the newer one wins.
    const older = current && next.version <= current.version;
    if (older && !(baseline && this.staleSnapshot)) return true;
    this.staleSnapshot = false;
    if (this.sentHostToken && !next.you.isHost) {
      this.store.hostToken.clear();
      this.sentHostToken = false;
    }
    this.store.roomCode.set(next.roomCode);
    this.update({ snapshot: next });
    return true;
  }

  /**
   * The party ended or the host removed this screen: the server has already unjoined
   * the socket and sends nothing more. A phone forgets its guest.
   */
  private onUnjoined(status: "ended" | "removed"): void {
    this.onDisconnect();
    if (this.screen === "phone") this.store.guestToken.clear();
    this.update({ status, connected: true, snapshot: null });
  }

  private onServerError(raw: unknown): void {
    const message = (raw as { message?: unknown } | null)?.message;
    if (typeof message === "string") this.update({ notice: message });
  }
}

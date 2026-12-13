// The client side of the party contract: join, versioned snapshots, acks, clock
// sync and the contract-version reload guard. Framework-free so it can be tested
// with a fake socket; React reads it through useParty.
import {
  CLIENT_EVENTS,
  CONTRACT_VERSION,
  ERROR_CODES,
  RoomSnapshotSchema,
  SERVER_EVENTS,
  estimateClockOffset,
  fail,
  newActionId,
  type Ack,
  type ClientEvent,
  type JoinResult,
  type RoomSnapshot,
  type Screen,
  type TimeSample,
} from "@karaoke/shared";
import type { PartyStore } from "./storage";
import type { PartyEnv, PartySocket, PartyState } from "./types";

export type { PartyEnv, PartySocket, PartyState, PartyStatus } from "./types";

export const ACK_TIMEOUT_MS = 8_000;
export const SYNC_EVERY_MS = 30_000;
const SAMPLES_KEPT = 12;
const FIRST_SAMPLES = 4;

type Profile = { name: string; avatarEmoji?: string };

const NO_ANSWER = fail(
  ERROR_CODES.INTERNAL,
  "The party server didn't answer. Check your connection and try again"
);

/** Join failures that send a phone back to the join form, and what to forget. */
const SETUP_FAILURES: Partial<Record<string, "roomCode" | "guestToken">> = {
  [ERROR_CODES.BAD_ROOM_CODE]: "roomCode",
  [ERROR_CODES.UNKNOWN_GUEST]: "guestToken",
  [ERROR_CODES.INVALID_NAME]: undefined,
  [ERROR_CODES.INVALID_PAYLOAD]: undefined,
};

export class PartyConnection {
  private readonly socket: PartySocket;
  private readonly screen: Screen;
  private readonly store: PartyStore;
  private readonly env: PartyEnv;
  private state: PartyState;
  private readonly listeners = new Set<(state: PartyState) => void>();
  private samples: TimeSample[] = [];
  private stopSync: (() => void) | null = null;
  private profile: Profile | null = null;
  private sentHostToken = false;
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
    this.state = {
      status: "connecting",
      connected: false,
      snapshot: null,
      offsetMs: 0,
      notice: null,
      setupError: null,
    };
    this.handlers = [
      ["connect", () => void this.onConnect()],
      ["disconnect", () => this.onDisconnect()],
      [SERVER_EVENTS.snapshot, (raw: unknown) => this.onSnapshot(raw, false)],
      [SERVER_EVENTS.error, (e: unknown) => this.onServerError(e)],
    ];
  }

  start(): void {
    for (const [event, fn] of this.handlers) this.socket.on(event, fn);
    if (this.socket.connected) void this.onConnect();
  }

  stop(): void {
    for (const [event, fn] of this.handlers) this.socket.off(event, fn);
    this.stopSync?.();
    this.stopSync = null;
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

  /** The room code this phone last joined or was linked to, for the join form. */
  storedRoomCode(): string | null {
    return this.store.roomCode.get();
  }

  dismissNotice(): void {
    this.update({ notice: null });
  }

  /** Server time now, by this client's clock estimate. */
  serverNow(): number {
    return this.env.now() + this.state.offsetMs;
  }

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

  /** A mutating intent: adds a fresh actionId so a retry can't apply twice. */
  act<T>(event: ClientEvent, payload: object = {}): Promise<Ack<T>> {
    return this.call<T>(event, { ...payload, actionId: newActionId() });
  }

  /** Phone join form: remembers the room code and joins as a new guest. */
  register(name: string, roomCode: string, avatarEmoji?: string): void {
    this.store.roomCode.set(roomCode);
    this.profile = { name, avatarEmoji };
    this.update({ setupError: null });
    if (this.socket.connected) void this.join();
  }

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
    this.stopSync?.();
    this.stopSync = null;
    this.update({ connected: false, status: "connecting" });
  }

  private joinPayload(): object | null {
    const hostToken = this.store.hostToken.get() ?? undefined;
    this.sentHostToken = hostToken !== undefined;
    const base = { contractVersion: CONTRACT_VERSION, screen: this.screen };
    if (this.screen !== "phone") return { ...base, hostToken };
    const roomCode = this.store.roomCode.get();
    const guestToken = this.store.guestToken.get() ?? undefined;
    if (!roomCode || (!guestToken && !this.profile)) return null;
    return guestToken
      ? { ...base, roomCode, guestToken, hostToken }
      : { ...base, roomCode, hostToken, ...this.profile };
  }

  private async join(): Promise<void> {
    const payload = this.joinPayload();
    if (!payload) {
      this.update({ status: "needs-setup" });
      return;
    }
    this.update({ status: "joining" });
    const reply = await this.call<JoinResult>(CLIENT_EVENTS.join, payload);
    if (!reply.ok) return this.onJoinFailed(reply.code, reply.message);
    if (reply.data.guestToken) this.store.guestToken.set(reply.data.guestToken);
    this.profile = null;
    this.update({ status: "joined", setupError: null });
    await this.resync();
    this.startSync();
  }

  private async onJoinFailed(code: string, message: string): Promise<void> {
    if (code === ERROR_CODES.CONTRACT_MISMATCH) return this.onOutdated();
    if (this.screen === "phone" && code in SETUP_FAILURES) {
      const forget = SETUP_FAILURES[code];
      if (forget) this.store[forget].clear();
      this.update({ status: "needs-setup", setupError: message });
      return;
    }
    this.update({ status: "connecting", notice: message });
  }

  /** Reloads once per server contract version; after that, asks for an update. */
  private async onOutdated(): Promise<void> {
    const server = String((await this.env.serverContract()) ?? "unknown");
    if (this.store.reloadedFor.get() === server) {
      this.update({ status: "outdated" });
      return;
    }
    this.store.reloadedFor.set(server);
    this.env.reload();
  }

  /** Takes the snapshot in the ack as the new baseline, whatever its version. */
  async resync(): Promise<void> {
    const reply = await this.call<RoomSnapshot>(CLIENT_EVENTS.resync);
    if (reply.ok) this.onSnapshot(reply.data, true);
  }

  private onSnapshot(raw: unknown, baseline: boolean): void {
    const parsed = RoomSnapshotSchema.safeParse(raw);
    if (!parsed.success) return;
    const next = parsed.data;
    const current = this.state.snapshot;
    if (!baseline && current && next.version <= current.version) return;
    if (this.sentHostToken && !next.you.isHost) {
      this.store.hostToken.clear();
      this.sentHostToken = false;
    }
    if (this.screen === "phone") this.store.roomCode.set(next.roomCode);
    this.update({ snapshot: next });
  }

  private onServerError(raw: unknown): void {
    const message = (raw as { message?: unknown } | null)?.message;
    if (typeof message === "string") this.update({ notice: message });
  }

  private startSync(): void {
    this.stopSync?.();
    void this.sampleClock(FIRST_SAMPLES);
    this.stopSync = this.env.every(SYNC_EVERY_MS, () => {
      void this.sampleClock(1);
    });
  }

  private async sampleClock(count: number): Promise<void> {
    for (let i = 0; i < count; i++) {
      const clientSentAt = this.env.now();
      const reply = await this.call<{ serverNow: number }>(
        CLIENT_EVENTS.timeSync,
        { clientSentAt }
      );
      if (!reply.ok) return;
      const sample = {
        clientSentAt,
        serverNow: reply.data.serverNow,
        clientReceivedAt: this.env.now(),
      };
      this.samples = [...this.samples, sample].slice(-SAMPLES_KEPT);
      this.update({ offsetMs: estimateClockOffset(this.samples) });
    }
  }
}

function isAck(reply: unknown): boolean {
  return (
    typeof reply === "object" &&
    reply !== null &&
    typeof (reply as { ok?: unknown }).ok === "boolean"
  );
}

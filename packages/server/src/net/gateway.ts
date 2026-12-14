// Socket.IO wiring: rate-limit each socket, validate every payload against the
// shared contract, gate on join and host rights, dedupe by actionId, reply through
// the ack (or an "error" event when the client sent no ack), and push a
// per-recipient snapshot after every change.
import {
  CLIENT_EVENTS,
  CLIENT_EVENT_SCHEMAS,
  ERROR_CODES,
  HOST_ONLY_EVENTS,
  PARTY_RULES,
  PRE_JOIN_EVENTS,
  SERVER_EVENTS,
  fail,
  takeToken,
  type Ack,
  type ClientEvent,
} from "@karaoke/shared";
import type { Server, Socket } from "socket.io";
import type { HostAuth } from "../auth/host-auth.ts";
import { hashToken } from "../auth/secrets.ts";
import type { Room } from "../room/core.ts";
import { buildSnapshot } from "../room/snapshot.ts";
import { META_KEYS } from "../room/types.ts";
import { transaction, type Db } from "../store/db.ts";
import { ActionCache, canonicalJson, type ActionKey } from "./action-cache.ts";
import {
  ASYNC_EVENTS,
  CONTRACT_MISMATCH,
  contractMismatch,
  runSafely,
  runSafelyAsync,
  splitArgs,
  validationMessage,
  type Reply,
} from "./gateway-helpers.ts";
import {
  HANDLERS,
  leave,
  type ClientCtx,
  type HandlerDeps,
} from "./handlers.ts";
import { SlidingWindow } from "./limits.ts";

export { runSafely } from "./gateway-helpers.ts";

const RATE_LIMITED = fail(
  ERROR_CODES.RATE_LIMITED,
  "Slow down a little and try again"
);
const SOCKET_LIMITS = {
  size: PARTY_RULES.socketEventBurst,
  refillMs: PARTY_RULES.socketEventRefillMs,
};

type Bound = { socket: Socket; ctx: ClientCtx };
type AnyHandler = (
  c: ClientCtx,
  p: unknown,
  d: HandlerDeps
) => Reply | Promise<Ack<unknown>>;

export function newContext(
  clientId: string,
  address: string,
  now: number
): ClientCtx {
  return {
    clientId,
    address,
    joined: false,
    screen: "phone",
    guestId: null,
    hostToken: null,
    bucket: { tokens: SOCKET_LIMITS.size, updatedAt: now },
    refusals: 0,
  };
}

/** Who an actionId belongs to: the guest, else the host device, else the socket. */
export function identityOf(ctx: ClientCtx): string {
  if (ctx.guestId) return ctx.guestId;
  if (ctx.hostToken) return `h:${hashToken(ctx.hostToken)}`;
  return `s:${ctx.clientId}`;
}

/** The idempotency key and canonical payload, or null for events without an actionId. */
function actionOf(event: ClientEvent, ctx: ClientCtx, data: unknown) {
  const { actionId, ...rest } = data as { actionId?: string };
  if (!actionId) return null;
  const key: ActionKey = { identity: identityOf(ctx), event, actionId };
  return { key, payload: canonicalJson(rest) };
}

/** Starts above both the last stored version and the clock, so it never goes back. */
function bootVersion(db: Db, now: number): number {
  const row = db
    .prepare("SELECT value FROM meta WHERE key = ?")
    .get(META_KEYS.snapshotVersion) as { value: string } | undefined;
  const stored = Number(row?.value ?? 0);
  return Math.max(Number.isFinite(stored) ? stored + 1 : 0, now);
}

export class Gateway {
  readonly deps: HandlerDeps;
  private readonly room: Room;
  private readonly auth: HostAuth;
  private readonly contexts = new Map<string, Bound>();
  private readonly actions: ActionCache;
  private readonly db: Db;
  /** Stored as it goes, so versions keep increasing across restarts. */
  private current: number;
  private pending = false;

  constructor(io: Server, room: Room, auth: HostAuth, db: Db) {
    this.room = room;
    this.auth = auth;
    this.db = db;
    this.actions = new ActionCache(db);
    this.current = bootVersion(db, room.now());
    this.deps = {
      room,
      auth,
      isHost: ctx => auth.isHost(ctx.hostToken, room.now()),
      version: () => this.current,
      roomCodeFailures: new SlidingWindow(PARTY_RULES.roomCodeFailureWindowMs),
      partyEnded: () => this.sendPhonesHome(),
    };
    room.onChange(() => this.scheduleBroadcast());
    room.onCheerTick(tick => this.toJoined(SERVER_EVENTS.cheerTick, tick));
    room.soundboard.onSound(s => this.toJoined(SERVER_EVENTS.sound, s));
    io.on("connection", socket => this.bind(socket));
  }

  version(): number {
    return this.current;
  }

  /** Streams outside the snapshot (cheer ticks, sounds) go to every joined socket. */
  private toJoined(event: string, payload: object): void {
    for (const { socket, ctx } of this.contexts.values()) {
      if (ctx.joined) socket.emit(event, payload);
    }
  }

  /** Coalesces every change made in one tick into a single broadcast. */
  private scheduleBroadcast(): void {
    if (this.pending) return;
    this.pending = true;
    queueMicrotask(() => this.broadcastNow());
  }

  broadcastNow(): void {
    this.pending = false;
    this.current += 1;
    this.room.deps.store.saveMeta(
      META_KEYS.snapshotVersion,
      String(this.current)
    );
    const pinSet = this.auth.pinSet();
    for (const { socket, ctx } of this.contexts.values()) {
      if (!ctx.joined) continue;
      const viewer = { ...ctx, isHost: this.deps.isHost(ctx) };
      socket.emit(
        SERVER_EVENTS.snapshot,
        buildSnapshot(this.room, viewer, this.current, pinSet)
      );
    }
  }

  /** Unjoins phones before the queued broadcast (no new code), tells them after commit. */
  private sendPhonesHome(): void {
    for (const { socket, ctx } of this.contexts.values()) {
      if (!ctx.joined || ctx.screen !== "phone") continue;
      ctx.joined = false;
      ctx.guestId = null;
      queueMicrotask(() => socket.emit(SERVER_EVENTS.partyEnded, {}));
    }
  }

  private gate(event: ClientEvent, ctx: ClientCtx): Ack<never> | null {
    if (!PRE_JOIN_EVENTS.includes(event) && !ctx.joined) {
      return fail(ERROR_CODES.NOT_JOINED, "Join the party first");
    }
    if (HOST_ONLY_EVENTS.includes(event) && !this.deps.isHost(ctx)) {
      return fail(ERROR_CODES.NOT_HOST, "Only the host can do that");
    }
    return null;
  }

  /** Per-socket token bucket. False when this event is over the limit. */
  private admit(ctx: ClientCtx): boolean {
    const taken = takeToken(ctx.bucket, this.room.now(), SOCKET_LIMITS);
    ctx.bucket = taken.bucket;
    ctx.refusals = taken.allowed ? 0 : ctx.refusals + 1;
    return taken.allowed;
  }

  /** Rate-limit, validate, gate, dedupe, run. */
  handle(
    event: ClientEvent,
    ctx: ClientCtx,
    raw: unknown
  ): Reply | Promise<Ack<unknown>> {
    if (!this.admit(ctx)) return RATE_LIMITED;
    if (contractMismatch(event, raw)) return CONTRACT_MISMATCH;
    const parsed = CLIENT_EVENT_SCHEMAS[event].safeParse(raw ?? {});
    if (!parsed.success) {
      return fail(
        ERROR_CODES.INVALID_PAYLOAD,
        validationMessage(event, parsed.error)
      );
    }
    const blocked = this.gate(event, ctx);
    if (blocked) return blocked;
    const now = this.room.now();
    this.markSeen(ctx, now);
    const action = actionOf(event, ctx, parsed.data);
    const seen = action && this.actions.get(action.key, action.payload, now);
    if (seen) return seen;
    const handler = HANDLERS[event] as AnyHandler;
    if (ASYNC_EVENTS.includes(event)) {
      // PIN checks await scrypt, so they can't sit inside one transaction; they
      // carry no actionId and commit their own writes.
      return runSafelyAsync(() => handler(ctx, parsed.data, this.deps));
    }
    // One transaction per command: its writes and its idempotency record commit
    // together, or a throw rolls them all back. Snapshots go out in a microtask,
    // after the commit.
    return runSafely(() =>
      transaction(this.db, () => {
        const reply = handler(ctx, parsed.data, this.deps) as Reply;
        if (reply && action) {
          this.actions.set(action.key, action.payload, reply, now);
        }
        return reply;
      })
    );
  }

  /** Any event counts as being seen (skip-vote eligibility). Memory only. */
  private markSeen(ctx: ClientCtx, now: number): void {
    const guest = ctx.guestId && this.room.state.guests.get(ctx.guestId);
    if (guest) guest.lastSeenAt = now;
  }

  private bind(socket: Socket): void {
    const bound = {
      socket,
      ctx: newContext(socket.id, socket.handshake.address, this.room.now()),
    };
    this.contexts.set(socket.id, bound);
    for (const event of Object.values(CLIENT_EVENTS)) {
      socket.on(event, (...args: unknown[]) =>
        this.dispatch(bound, event, args)
      );
    }
    socket.on("disconnect", () => {
      this.contexts.delete(socket.id);
      leave(bound.ctx, this.room);
    });
  }

  /**
   * Replies through the ack, or with an "error" event when there is none. A socket
   * that keeps flooding past the rate limit is disconnected.
   */
  private dispatch(
    { socket, ctx }: Bound,
    event: ClientEvent,
    args: unknown[]
  ) {
    const { ack, payload } = splitArgs(args);
    const send = (reply: Reply) => {
      if (!reply) return;
      if (ack) ack(reply);
      else if (!reply.ok && reply.code !== ERROR_CODES.RATE_LIMITED) {
        socket.emit(SERVER_EVENTS.error, {
          code: reply.code,
          message: reply.message,
        });
      }
    };
    const reply = this.handle(event, ctx, payload);
    if (ctx.refusals >= PARTY_RULES.socketAbuseLimit) {
      socket.disconnect(true);
      return;
    }
    if (reply instanceof Promise) void reply.then(send);
    else send(reply);
  }
}

export function attachGateway(
  io: Server,
  room: Room,
  auth: HostAuth,
  db: Db
): Gateway {
  return new Gateway(io, room, auth, db);
}

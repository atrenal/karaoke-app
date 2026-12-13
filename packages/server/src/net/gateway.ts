// Socket.IO wiring: validate every payload against the shared contract, gate on
// join and host rights, dedupe by actionId, reply through the ack (or an "error"
// event when the client sent no ack), and push a per-recipient snapshot after
// every change.
import {
  CLIENT_EVENTS,
  CLIENT_EVENT_SCHEMAS,
  CONTRACT_VERSION,
  ERROR_CODES,
  HOST_ONLY_EVENTS,
  SERVER_EVENTS,
  fail,
  type Ack,
  type ClientEvent,
} from "@karaoke/shared";
import type { Server, Socket } from "socket.io";
import type { HostAuth } from "../auth/host-auth.ts";
import type { Room } from "../room/core.ts";
import { buildSnapshot } from "../room/snapshot.ts";
import { ActionCache } from "./action-cache.ts";
import {
  HANDLERS,
  leave,
  type ClientCtx,
  type HandlerDeps,
} from "./handlers.ts";

const OPEN_EVENTS: readonly ClientEvent[] = [
  CLIENT_EVENTS.join,
  CLIENT_EVENTS.timeSync,
];

const CONTRACT_MISMATCH = fail(
  ERROR_CODES.CONTRACT_MISMATCH,
  "This page is out of date. Reload to update it"
);

/**
 * Checked before the schema, so a client built for another contract version is told
 * to reload instead of getting a validation error it can't act on.
 */
function contractMismatch(event: ClientEvent, raw: unknown): boolean {
  if (event !== CLIENT_EVENTS.join) return false;
  const version = (raw as { contractVersion?: unknown } | null)
    ?.contractVersion;
  return version !== CONTRACT_VERSION;
}

function validationMessage(
  event: string,
  error: { issues: { path: PropertyKey[]; message: string }[] }
) {
  const issue = error.issues[0];
  const where = issue?.path.length
    ? ` (${issue.path.map(String).join(".")})`
    : "";
  return `Invalid ${event} request${where}: ${issue?.message ?? "bad payload"}`;
}

type Bound = { socket: Socket; ctx: ClientCtx };
type AnyHandler = (
  c: ClientCtx,
  p: unknown,
  d: HandlerDeps
) => Ack<unknown> | null;

function newContext(clientId: string): ClientCtx {
  return {
    clientId,
    joined: false,
    screen: "phone",
    guestId: null,
    hostToken: null,
  };
}

/** Splits Socket.IO's (payload?, ack?) arguments. */
function splitArgs(args: unknown[]) {
  const last = args[args.length - 1];
  const ack =
    typeof last === "function" ? (last as (r: unknown) => void) : null;
  const payload = ack && args.length === 1 ? undefined : args[0];
  return { ack, payload };
}

export class Gateway {
  readonly deps: HandlerDeps;
  private readonly room: Room;
  private readonly auth: HostAuth;
  private readonly contexts = new Map<string, Bound>();
  private readonly actions = new ActionCache();
  /** Starts at boot time so versions keep increasing across restarts. */
  private current: number;
  private pending = false;

  constructor(io: Server, room: Room, auth: HostAuth) {
    this.room = room;
    this.auth = auth;
    this.current = room.now();
    this.deps = {
      room,
      auth,
      isHost: ctx => auth.isHost(ctx.hostToken, room.now()),
      version: () => this.current,
    };
    room.onChange(() => this.scheduleBroadcast());
    io.on("connection", socket => this.bind(socket));
  }

  version(): number {
    return this.current;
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

  private gate(event: ClientEvent, ctx: ClientCtx): Ack<never> | null {
    if (!OPEN_EVENTS.includes(event) && !ctx.joined) {
      return fail(ERROR_CODES.NOT_JOINED, "Join the party first");
    }
    if (HOST_ONLY_EVENTS.includes(event) && !this.deps.isHost(ctx)) {
      return fail(ERROR_CODES.NOT_HOST, "Only the host can do that");
    }
    return null;
  }

  /** Validate, gate, dedupe, run. */
  handle(
    event: ClientEvent,
    ctx: ClientCtx,
    raw: unknown
  ): Ack<unknown> | null {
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
    const { actionId } = parsed.data as { actionId?: string };
    const client = ctx.guestId ?? ctx.clientId;
    const now = this.room.now();
    const seen = actionId ? this.actions.get(client, actionId, now) : undefined;
    if (seen) return seen;
    const handler = HANDLERS[event] as AnyHandler;
    const reply = runSafely(() => handler(ctx, parsed.data, this.deps));
    if (reply && actionId) this.actions.set(client, actionId, reply, now);
    return reply;
  }

  private bind(socket: Socket): void {
    const bound = { socket, ctx: newContext(socket.id) };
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

  /** Replies through the ack, or with an "error" event when there is none. */
  private dispatch(
    { socket, ctx }: Bound,
    event: ClientEvent,
    args: unknown[]
  ) {
    const { ack, payload } = splitArgs(args);
    const reply = this.handle(event, ctx, payload);
    if (!reply) return;
    if (ack) ack(reply);
    else if (!reply.ok) {
      socket.emit(SERVER_EVENTS.error, {
        code: reply.code,
        message: reply.message,
      });
    }
  }
}

export function attachGateway(io: Server, room: Room, auth: HostAuth): Gateway {
  return new Gateway(io, room, auth);
}

/** A bug in a handler becomes an INTERNAL reply instead of a dead socket. */
export function runSafely(fn: () => Ack<unknown> | null): Ack<unknown> | null {
  try {
    return fn();
  } catch (error) {
    console.error("[party] handler failed:", error);
    return fail(ERROR_CODES.INTERNAL, "Something went wrong on the server");
  }
}

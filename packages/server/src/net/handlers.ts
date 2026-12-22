// One handler per client event. The gateway has already validated the payload,
// checked the socket has joined, and checked host rights for host-only events.
import {
  CLIENT_EVENTS,
  CLIENT_EVENT_SCHEMAS,
  ERROR_CODES,
  fail,
  ok,
  PARTY_RULES,
  type Ack,
  type ClientEvent,
  type Screen,
  type TokenBucket,
} from "@karaoke/shared";
import type { z } from "zod";
import type { HostAuth, HostGrant } from "../auth/host-auth.ts";
import type { Room } from "../room/core.ts";
import {
  guestConnected,
  guestDisconnected,
  joinGuest,
  updateProfile,
} from "../room/guests.ts";
import { playback, hostSkip, playbackReport } from "../room/playback.ts";
import { approveSong, setApproval } from "../room/approval.ts";
import {
  clearVideoCache,
  setForceYtdlp,
  setKeylessSearch,
  setVideoFallback,
} from "../room/fallback.ts";
import { setAutoDj } from "../room/auto-dj.ts";
import { autoplayResume, setAutoplay } from "../room/autoplay.ts";
import { setVideoCacheSongs } from "../room/prefetch.ts";
import { requeueSong } from "../room/requeue.ts";
import { endParty, setDurations } from "../room/party-commands.ts";
import { sendShoutOut } from "../room/shout-outs.ts";
import { setSongCatalog, setSoundboard } from "../room/soundboard.ts";
import { setGapMusic } from "../room/gap-music.ts";
import { addSong, moveSong, removeSong } from "../room/queue-commands.ts";
import { buildSnapshot, type HostView } from "../room/snapshot.ts";
import { ADMIN_HANDLERS } from "./admin-handlers.ts";
import { tvClaim } from "../room/tv-commands.ts";
import { hostAgreeSkip, voteSkip } from "../room/vote-skip.ts";
import type { SlidingWindow } from "./limits.ts";

/** Per-socket state. */
export type ClientCtx = {
  clientId: string;
  /** Remote address of the socket. PIN and room-code failures are counted per address. */
  address: string;
  joined: boolean;
  screen: Screen;
  guestId: string | null;
  hostToken: string | null;
  /** Per-socket event rate limit (PARTY_RULES.socketEvent*). */
  bucket: TokenBucket;
  /** Events refused by the rate limit since the last one let through. */
  refusals: number;
};

export type HandlerDeps = {
  room: Room;
  auth: HostAuth;
  isHost(ctx: ClientCtx): boolean;
  version(): number;
  /** Wrong room codes per address, in a sliding window. */
  roomCodeFailures: SlidingWindow;
  /** After end-party: tells every phone and unjoins it. */
  partyEnded(): void;
  screens: ScreenOps;
  /** The PIN setting and, for a host, the host devices (snapshots). */
  hostView(viewer: ClientCtx): HostView;
};

/** The connected sockets, for host commands that act on other screens. */
export type ScreenOps = {
  /** Joined sockets that match. */
  find(match: (ctx: ClientCtx) => boolean): ClientCtx[];
  /** Unjoins them and sends each one "removed". */
  unjoin(clientIds: readonly string[]): void;
  sendTo(clientId: string, event: string, payload: object): void;
};

type Payload<E extends ClientEvent> = z.infer<(typeof CLIENT_EVENT_SCHEMAS)[E]>;
export type Handler<E extends ClientEvent> = (
  ctx: ClientCtx,
  payload: Payload<E>,
  deps: HandlerDeps
) => Ack<unknown> | null | Promise<Ack<unknown>>;
export type Handlers = { [E in ClientEvent]: Handler<E> };

const NOT_A_GUEST = fail(
  ERROR_CODES.NOT_JOINED,
  "Join the party from your phone first"
);

/** Forgets the socket's previous identity, so joining twice doesn't leak presence. */
export function leave(ctx: ClientCtx, room: Room): void {
  if (ctx.guestId) guestDisconnected(room, ctx.guestId);
  if (ctx.joined && ctx.screen === "tv") room.tv.left(ctx.clientId);
  ctx.joined = false;
  ctx.guestId = null;
}

const TOO_MANY_CODES = fail(
  ERROR_CODES.RATE_LIMITED,
  "Too many wrong room codes. Wait a minute and try again"
);

/**
 * Every screen needs the room code, except a TV or admin screen that joins with a
 * valid host token (it unlocked with the PIN before it knew the code).
 */
function checkRoomCode(
  ctx: ClientCtx,
  p: Payload<"join">,
  { room, auth, roomCodeFailures }: HandlerDeps
): Ack<never> | null {
  const now = room.now();
  if (p.roomCode === undefined) {
    if (p.screen !== "phone" && auth.isHost(p.hostToken ?? null, now)) {
      return null;
    }
    return fail(
      ERROR_CODES.BAD_ROOM_CODE,
      "Open this screen with its room code link, or unlock it with the host PIN"
    );
  }
  const limit = PARTY_RULES.roomCodeFailuresPerClient;
  if (roomCodeFailures.count(now, ctx.address) >= limit) return TOO_MANY_CODES;
  if (p.roomCode === room.state.roomCode) return null;
  roomCodeFailures.add(ctx.address, now);
  return fail(
    ERROR_CODES.BAD_ROOM_CODE,
    "That room code doesn't match this party"
  );
}

const join: Handler<"join"> = (ctx, p, deps) => {
  const { room, auth } = deps;
  const refused = checkRoomCode(ctx, p, deps);
  if (refused) return refused;
  let guestToken: string | null = null;
  let guestId: string | null = null;
  let firstHost: string | null = null;
  if (p.screen === "phone") {
    const result = joinGuest(room, p);
    if (!result.ok) return result;
    guestToken = result.data.guestToken;
    guestId = result.data.guest.id;
    // The first guest of a party with no PIN becomes its host.
    if (guestToken)
      firstHost = auth.grantFirstHost(room.now())?.hostToken ?? null;
  } else if (!auth.isHost(p.hostToken ?? null, room.now())) {
    // While the host has the PIN off, TV and admin screens are hosts.
    firstHost = auth.grantWithoutPin(room.now())?.hostToken ?? null;
  }
  leave(ctx, room);
  const hostToken = firstHost ?? p.hostToken ?? null;
  ctx.hostToken = auth.isHost(hostToken, room.now()) ? hostToken : null;
  ctx.screen = p.screen;
  ctx.guestId = guestId;
  ctx.joined = true;
  if (guestId) guestConnected(room, guestId);
  if (p.screen === "tv") room.tv.joined(ctx.clientId);
  // A room stopped by a restart plays on once there is a TV to show it.
  if (!autoplayResume(room)) room.changed();
  return ok({
    guestId,
    guestToken,
    isHost: ctx.hostToken !== null,
    hostToken: firstHost,
  });
};

/** After a PIN unlocks: the socket holds the token; a joined one gets a snapshot. */
function granted(ctx: ClientCtx, room: Room, reply: Ack<HostGrant>) {
  if (reply.ok) {
    ctx.hostToken = reply.data.hostToken;
    room.changed();
  }
  return reply;
}

const asGuest = <T>(ctx: ClientCtx, fn: (guestId: string) => Ack<T>) =>
  ctx.guestId ? fn(ctx.guestId) : NOT_A_GUEST;

export const HANDLERS: Handlers = {
  [CLIENT_EVENTS.join]: join,
  [CLIENT_EVENTS.updateProfile]: (ctx, p, { room }) =>
    asGuest(ctx, id => updateProfile(room, id, p)),
  [CLIENT_EVENTS.timeSync]: (_ctx, p, { room }) =>
    ok({ clientSentAt: p.clientSentAt, serverNow: room.now() }),
  [CLIENT_EVENTS.resync]: (ctx, _p, deps) =>
    ok(
      buildSnapshot(
        deps.room,
        { ...ctx, isHost: deps.isHost(ctx) },
        deps.version(),
        deps.auth.pinSet(),
        deps.hostView(ctx)
      )
    ),
  [CLIENT_EVENTS.addSong]: (ctx, p, deps) =>
    asGuest(ctx, guestId =>
      addSong(deps.room, guestId, p.trackId, deps.isHost(ctx))
    ),
  [CLIENT_EVENTS.removeSong]: (ctx, p, deps) =>
    removeSong(
      deps.room,
      { guestId: ctx.guestId, isHost: deps.isHost(ctx) },
      p.queueItemId
    ),
  [CLIENT_EVENTS.moveSong]: (_ctx, p, { room }) =>
    moveSong(room, p.queueItemId, p.beforeId),
  [CLIENT_EVENTS.playback]: (_ctx, p, { room }) => playback(room, p),
  [CLIENT_EVENTS.skip]: (_ctx, _p, { room }) => hostSkip(room),
  // A host's vote skips at once; a host screen that isn't a guest agrees directly.
  [CLIENT_EVENTS.voteSkip]: (ctx, p, { room, isHost }) => {
    const host = isHost(ctx);
    if (!ctx.guestId && host) return hostAgreeSkip(room, p.queueItemId);
    return asGuest(ctx, id => voteSkip(room, id, p.queueItemId, host));
  },
  // Unacked and lossy: a batch from a TV or admin screen, or one over the guest's
  // rate limit, is dropped silently.
  [CLIENT_EVENTS.cheer]: (ctx, p, { room }) => {
    if (ctx.guestId) room.cheering.receive(ctx.guestId, p);
    return null;
  },
  // Unacked and lossy like cheers: dropped while the soundboard is off, from a
  // screen that isn't a guest, or over a rate limit.
  [CLIENT_EVENTS.playSound]: (ctx, p, { room }) => {
    if (ctx.guestId && room.state.soundboard) {
      room.soundboard.play(ctx.guestId, p.sound);
    }
    return null;
  },
  // Unacked and lossy too: dropped outside a song, from the singer, from a screen
  // that isn't a guest, or over a limit.
  [CLIENT_EVENTS.shoutOut]: (ctx, p, { room }) => {
    if (ctx.guestId) sendShoutOut(room, ctx.guestId, p.shout);
    return null;
  },
  [CLIENT_EVENTS.playbackReport]: (ctx, p, { room }) =>
    room.tv.main === ctx.clientId
      ? playbackReport(room, p)
      : fail(ERROR_CODES.NOT_MAIN_TV, "Only the main TV reports playback"),
  // Async: scrypt runs off the event loop. Neither carries an actionId, so they
  // skip the action cache, and each writes in its own transaction.
  [CLIENT_EVENTS.hostUnlock]: async (ctx, p, { room, auth }) => {
    const inRoom = ctx.joined && ctx.screen !== "phone";
    const now = room.now();
    return granted(
      ctx,
      room,
      await auth.unlock(p.pin, ctx.address, now, inRoom)
    );
  },
  [CLIENT_EVENTS.setPin]: async (ctx, p, { room, auth }) =>
    granted(
      ctx,
      room,
      await auth.setPin(p.pin, p.currentPin, ctx.address, room.now())
    ),
  [CLIENT_EVENTS.tvClaim]: (ctx, p, { room }) => tvClaim(room, ctx, p.tvId),
  [CLIENT_EVENTS.setDurations]: (_ctx, p, { room }) => setDurations(room, p),
  [CLIENT_EVENTS.setApproval]: (_ctx, p, { room }) =>
    setApproval(room, p.required),
  [CLIENT_EVENTS.setVideoFallback]: (_ctx, p, { room }) =>
    setVideoFallback(room, p.on),
  [CLIENT_EVENTS.clearVideoCache]: (_ctx, _p, { room }) =>
    clearVideoCache(room),
  [CLIENT_EVENTS.setVideoCacheSongs]: (_ctx, p, { room }) =>
    setVideoCacheSongs(room, p.songs),
  [CLIENT_EVENTS.setKeylessSearch]: (_ctx, p, { room }) =>
    setKeylessSearch(room, p.on),
  [CLIENT_EVENTS.setForceYtdlp]: (_ctx, p, { room }) =>
    setForceYtdlp(room, p.on),
  [CLIENT_EVENTS.setAutoplay]: (_ctx, p, { room }) => setAutoplay(room, p.on),
  [CLIENT_EVENTS.setAutoDj]: (_ctx, p, { room }) => setAutoDj(room, p.on),
  [CLIENT_EVENTS.setGapMusic]: (_ctx, p, { room }) => setGapMusic(room, p.on),
  [CLIENT_EVENTS.requeueSong]: (_ctx, p, { room }) =>
    requeueSong(room, p.queueItemId, p.next),
  [CLIENT_EVENTS.approveSong]: (_ctx, p, { room }) =>
    approveSong(room, p.queueItemId),
  [CLIENT_EVENTS.setSoundboard]: (_ctx, p, { room }) =>
    setSoundboard(room, p.enabled),
  [CLIENT_EVENTS.setSongCatalog]: (_ctx, p, { room }) =>
    setSongCatalog(room, p.on),
  [CLIENT_EVENTS.endParty]: (ctx, p, deps) => {
    const reply = endParty(deps.room, p.newRoomCode);
    if (!reply.ok) return reply;
    deps.partyEnded();
    // The PIN goes back on with the next party: hosts made while it was off go.
    if (!deps.auth.pinRequired()) deps.auth.setPinRequired(true, ctx.hostToken);
    return reply;
  },
  ...ADMIN_HANDLERS,
};

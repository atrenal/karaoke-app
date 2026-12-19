// Every connected socket and what it has joined as. The gateway pushes snapshots and
// streams through it; host commands use it to reach one screen (identify-tv),
// unjoin screens (kick-tv, kick-guest, end-party) and list host devices.
import { SERVER_EVENTS, type HostSession, type Screen } from "@karaoke/shared";
import { createHash } from "node:crypto";
import type { Socket } from "socket.io";
import { hashToken } from "../auth/secrets.ts";
import type { Room } from "../room/core.ts";
import { guestDisconnected } from "../room/guests.ts";
import type { ClientCtx, ScreenOps } from "./handlers.ts";

export type Bound = { socket: Socket; ctx: ClientCtx };

/** A host device's public id: from its token's hash, so the token never shows. */
export function hostIdOf(hostToken: string): string {
  const hash = hashToken(hostToken);
  const id = createHash("sha256").update(`host-id:${hash}`).digest("base64url");
  return `host_${id.slice(0, 16)}`;
}

type Device = HostSession & { tokenHash: string };

export class Screens implements ScreenOps {
  private readonly all = new Map<string, Bound>();
  private readonly room: Room;

  constructor(room: Room) {
    this.room = room;
  }

  add(bound: Bound): void {
    this.all.set(bound.socket.id, bound);
  }

  delete(clientId: string): void {
    this.all.delete(clientId);
  }

  *joined(): Generator<Bound> {
    for (const bound of this.all.values()) if (bound.ctx.joined) yield bound;
  }

  emitJoined(event: string, payload: object): void {
    for (const { socket } of this.joined()) socket.emit(event, payload);
  }

  sendTo(clientId: string, event: string, payload: object): void {
    this.all.get(clientId)?.socket.emit(event, payload);
  }

  find(match: (ctx: ClientCtx) => boolean): ClientCtx[] {
    return [...this.joined()].map(b => b.ctx).filter(match);
  }

  /**
   * Unjoins these sockets and, after the queued broadcast, tells each one with
   * `event` (removed, party-ended). A TV hands over at once; a guest goes offline.
   */
  unjoin(clientIds: readonly string[], event: string = SERVER_EVENTS.removed) {
    for (const clientId of clientIds) {
      const bound = this.all.get(clientId);
      if (!bound?.ctx.joined) continue;
      const { ctx, socket } = bound;
      if (ctx.guestId && this.room.state.guests.has(ctx.guestId)) {
        guestDisconnected(this.room, ctx.guestId);
      }
      if (ctx.screen === "tv") this.room.tv.kicked(clientId);
      ctx.joined = false;
      ctx.guestId = null;
      queueMicrotask(() => socket.emit(event, {}));
    }
  }

  /** Joined phones, for end-party. */
  phones(): string[] {
    return this.find(c => c.screen === "phone").map(c => c.clientId);
  }

  /** Joined sockets whose host token is still valid, grouped by device. */
  hostDevices(isHost: (ctx: ClientCtx) => boolean): Device[] {
    const devices = new Map<string, Device>();
    for (const ctx of this.find(c => c.hostToken !== null && isHost(c))) {
      const token = ctx.hostToken as string;
      const device = devices.get(token) ?? newDevice(token);
      devices.set(token, device);
      addScreen(device, ctx, this.room);
    }
    return [...devices.values()];
  }
}

function newDevice(token: string): Device {
  return {
    id: hostIdOf(token),
    tokenHash: hashToken(token),
    guestName: null,
    screens: [],
    tvNumbers: [],
    you: false,
  };
}

function addScreen(device: Device, ctx: ClientCtx, room: Room): void {
  const screen: Screen = ctx.screen;
  if (!device.screens.includes(screen)) device.screens.push(screen);
  const guest = ctx.guestId ? room.state.guests.get(ctx.guestId) : undefined;
  if (guest) device.guestName = guest.name;
  const tv = screen === "tv" ? room.tv.numberOf(ctx.clientId) : null;
  if (tv !== null) device.tvNumbers.push(tv);
}

/** The list as one host device sees it. */
export function hostListFor(
  devices: readonly Device[],
  viewerToken: string | null
): HostSession[] {
  const own = viewerToken ? hostIdOf(viewerToken) : null;
  return devices.map(({ tokenHash: _hash, ...d }) => ({
    ...d,
    tvNumbers: [...d.tvNumbers].sort((a, b) => a - b),
    you: d.id === own,
  }));
}

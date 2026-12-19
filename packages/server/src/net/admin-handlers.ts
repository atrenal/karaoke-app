// Host-only handlers that reach other screens: remove a TV or a guest, take host
// rights from a device, point at a TV, the PIN switch, announcements and last call.
// The gateway has already checked host rights.
import {
  CLIENT_EVENTS,
  ERROR_CODES,
  SERVER_EVENTS,
  fail,
  ok,
  type Ack,
} from "@karaoke/shared";
import { hashToken } from "../auth/secrets.ts";
import {
  announce,
  removeGuest,
  setQueueLocked,
} from "../room/admin-commands.ts";
import type { Room } from "../room/core.ts";
import type { ClientCtx, Handler, HandlerDeps } from "./handlers.ts";
import { hostIdOf } from "./screens.ts";

const GONE = fail(ERROR_CODES.TV_NOT_FOUND, "That TV isn't connected any more");
const SELF_TV = fail(
  ERROR_CODES.INVALID_PAYLOAD,
  "That's the screen you're using"
);
const SELF_HOST = fail(
  ERROR_CODES.INVALID_PAYLOAD,
  "That's you. Remove another host"
);

/** A connected TV's socket by its public id, or an error. */
function tvSocket(room: Room, tvId: string): string | Ack<never> {
  return room.tv.clientOf(tvId) ?? GONE;
}

const kickTv: Handler<"kick-tv"> = (ctx, p, { room, screens }) => {
  const target = tvSocket(room, p.tvId);
  if (typeof target !== "string") return target;
  if (target === ctx.clientId) return SELF_TV;
  screens.unjoin([target]);
  room.changed();
  return ok(null);
};

const identifyTv: Handler<"identify-tv"> = (_ctx, p, { room, screens }) => {
  const target = tvSocket(room, p.tvId);
  if (typeof target !== "string") return target;
  const number = room.tv.numberOf(target) ?? 1;
  screens.sendTo(target, SERVER_EVENTS.identify, { number });
  return ok(null);
};

/** Takes host rights from these sockets' tokens. */
function revokeTokens(deps: HandlerDeps, holders: ClientCtx[]): void {
  const tokens = new Set(holders.flatMap(c => c.hostToken ?? []));
  deps.auth.revoke([...tokens].map(hashToken));
  for (const holder of holders) holder.hostToken = null;
}

/** One device by its id, or every device but the sender's (hostId null). */
const revokeHost: Handler<"revoke-host"> = (ctx, p, deps) => {
  const own = ctx.hostToken;
  if (p.hostId === null) {
    deps.auth.revokeAllExcept(own);
    revokeTokens(
      deps,
      deps.screens.find(c => c.hostToken !== null && c.hostToken !== own)
    );
    deps.room.changed();
    return ok(null);
  }
  const holders = deps.screens.find(
    c => c.hostToken !== null && hostIdOf(c.hostToken) === p.hostId
  );
  if (holders.length === 0) {
    return fail(ERROR_CODES.HOST_NOT_FOUND, "That host isn't connected now");
  }
  if (holders.some(c => c.hostToken === own)) return SELF_HOST;
  revokeTokens(deps, holders);
  deps.room.changed();
  return ok(null);
};

const setPinRequired: Handler<"set-pin-required"> = (ctx, p, deps) => {
  const reply = deps.auth.setPinRequired(p.required, ctx.hostToken);
  if (!reply.ok) return reply;
  if (p.required) {
    const others = deps.screens.find(
      c => c.hostToken !== null && c.hostToken !== ctx.hostToken
    );
    for (const other of others) other.hostToken = null;
  }
  deps.room.changed();
  return reply;
};

/** Their phones are told and unjoined, and any host rights they held go too. */
const kickGuest: Handler<"kick-guest"> = (ctx, p, deps) => {
  const { room, screens } = deps;
  if (ctx.guestId === p.guestId) {
    return fail(ERROR_CODES.INVALID_PAYLOAD, "You can't remove yourself");
  }
  if (!room.state.guests.has(p.guestId)) {
    return fail(ERROR_CODES.UNKNOWN_GUEST, "That guest has already left");
  }
  const phones = screens.find(c => c.guestId === p.guestId);
  revokeTokens(deps, phones);
  screens.unjoin(phones.map(c => c.clientId));
  return removeGuest(room, p.guestId);
};

export const ADMIN_HANDLERS = {
  [CLIENT_EVENTS.kickTv]: kickTv,
  [CLIENT_EVENTS.identifyTv]: identifyTv,
  [CLIENT_EVENTS.revokeHost]: revokeHost,
  [CLIENT_EVENTS.setPinRequired]: setPinRequired,
  [CLIENT_EVENTS.announce]: ((_ctx, p, { room }) =>
    announce(room, p.text)) as Handler<"announce">,
  [CLIENT_EVENTS.setQueueLocked]: ((_ctx, p, { room }) =>
    setQueueLocked(room, p.locked)) as Handler<"set-queue-locked">,
  [CLIENT_EVENTS.kickGuest]: kickGuest,
};

// @vitest-environment node
// Autoplay (#138): songs never wait for the host.
import { afterEach, describe, expect, it } from "vitest";
import { CONTRACT_VERSION } from "@karaoke/shared";
import {
  autoplayResume,
  setAutoplay,
} from "../../packages/server/src/room/autoplay.ts";
import {
  approveSong,
  setApproval,
} from "../../packages/server/src/room/approval.ts";
import { playback } from "../../packages/server/src/room/playback.ts";
import { endParty } from "../../packages/server/src/room/party-commands.ts";
import { addSong } from "../../packages/server/src/room/queue-commands.ts";
import { makeRoom, guest, LONG, SHORT } from "./helpers.ts";
import { actionId, startHarness, type Harness } from "./socket-harness.ts";

function singing() {
  const ctx = makeRoom();
  const alice = guest(ctx.room, "Alice");
  addSong(ctx.room, alice, LONG.id);
  ctx.clock.advance(15_000);
  return { ...ctx, alice };
}

const stop = (room: ReturnType<typeof makeRoom>["room"]) =>
  playback(room, { actionId: actionId(), action: "stop" });

describe("autoplay", () => {
  it("is on by default and plays on after a restart once a TV is there", () => {
    const { room, db } = singing();
    room.dispose();
    const after = makeRoom({ db }).room;
    expect(after.state.autoplay).toBe(true);
    expect(after.state.phase.phase).toBe("stopped");
    expect(autoplayResume(after)).toBe(false); // no TV to show it yet
    after.tv.joined("tv-1");
    expect(autoplayResume(after)).toBe(true);
    expect(after.state.phase.phase).toBe("bumper");
  });

  it("keeps the host's stop until a song is added, which then starts", () => {
    const { room, alice } = singing();
    room.tv.joined("tv-1");
    stop(room);
    expect(autoplayResume(room)).toBe(false);
    expect(room.state.phase.phase).toBe("stopped");
    addSong(room, alice, SHORT.id);
    expect(room.state.phase.phase).toBe("bumper");
  });

  it("waits for the host when turned off, and the setting outlasts a restart", () => {
    const { room, db, alice } = singing();
    setAutoplay(room, false);
    stop(room);
    addSong(room, alice, SHORT.id);
    expect(room.state.phase.phase).toBe("stopped");
    room.dispose();
    const after = makeRoom({ db }).room;
    expect(after.state.autoplay).toBe(false);
    after.tv.joined("tv-1");
    expect(autoplayResume(after)).toBe(false);
    setAutoplay(after, true);
    expect(after.state.phase.phase).toBe("bumper");
  });

  it("keeps the host's stop through a restart", () => {
    const { room, db } = singing();
    room.tv.joined("tv-1");
    stop(room);
    room.dispose();
    const after = makeRoom({ db }).room;
    after.tv.joined("tv-1");
    expect(autoplayResume(after)).toBe(false);
    expect(after.state.phase.phase).toBe("stopped");
    setAutoplay(after, true); // turning it on doesn't lift the host's stop
    expect(after.state.phase.phase).toBe("stopped");
  });

  it("holds a song added with no TV until one joins", () => {
    const { room, alice } = singing();
    stop(room);
    addSong(room, alice, SHORT.id);
    expect(room.state.phase.phase).toBe("stopped");
    room.tv.joined("tv-1");
    expect(autoplayResume(room)).toBe(true);
  });

  it("starts on approval, not on the request", () => {
    const { room, alice } = singing();
    room.tv.joined("tv-1");
    setApproval(room, true);
    stop(room);
    addSong(room, alice, SHORT.id);
    expect(room.state.phase.phase).toBe("stopped");
    approveSong(room, room.state.requests[0]!.id);
    expect(room.state.phase.phase).toBe("bumper");
  });

  it("plays on when a host claims a TV for a room without one", () => {
    const { room, db } = singing();
    room.dispose();
    const after = makeRoom({ db }).room;
    after.tv.claim("tv-2");
    expect(autoplayResume(after)).toBe(true);
  });

  it("forgets the host's stop when the party ends", () => {
    const { room, db } = singing();
    stop(room);
    endParty(room, false);
    room.dispose();
    const after = makeRoom({ db }).room;
    expect(after.state.heldByHost).toBe(false);
  });
});

describe("autoplay over the socket", () => {
  let h: Harness;
  afterEach(async () => h.close());

  it("is a host setting every screen sees", async () => {
    h = await startHarness();
    const roomCode = h.party.room.state.roomCode;
    const join = (screen: string, name?: string) =>
      h.client().then(async c => {
        await c.call("join", {
          contractVersion: CONTRACT_VERSION,
          roomCode,
          screen,
          name,
        });
        return c;
      });
    const alice = await join("phone", "Alice");
    const admin = await join("admin");
    await admin.call("set-pin", { pin: "1234" });
    expect(alice.latest().rules.autoplay).toBe(true);
    expect(
      await alice.call("set-autoplay", { actionId: actionId(), on: false })
    ).toMatchObject({ code: "NOT_HOST" });
    expect(
      await admin.call("set-autoplay", { actionId: actionId(), on: false })
    ).toEqual({ ok: true, data: null });
    await alice.waitFor(s => !s.rules.autoplay);
  });
});

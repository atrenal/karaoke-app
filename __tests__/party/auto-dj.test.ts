// @vitest-environment node
// Party DJ: when the queue runs out after a song, a related song plays.
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  CONTRACT_VERSION,
  PARTY_DJ,
  isPartyDjItem,
  type Track,
} from "@karaoke/shared";
import {
  DJ_MAX_FAILURES,
  DJ_MAX_IN_A_ROW,
  setAutoDj,
} from "../../packages/server/src/room/auto-dj.ts";
import { setAutoplay } from "../../packages/server/src/room/autoplay.ts";
import { playback } from "../../packages/server/src/room/playback.ts";
import { endParty } from "../../packages/server/src/room/party-commands.ts";
import { addSong } from "../../packages/server/src/room/queue-commands.ts";
import type { FindRelated } from "../../packages/server/src/room/types.ts";
import { guest, makeRoom, SHORT, VIDEO_YT } from "./helpers.ts";
import { actionId, startHarness, type Harness } from "./socket-harness.ts";

const related = (n: number): Track => ({
  ...VIDEO_YT,
  id: `youtube:rel${n}`,
  sourceId: `rel${n}`,
  title: `Related ${n}`,
});

/** Lets the DJ's search (a resolved promise) finish. */
const flush = () => new Promise(resolve => setTimeout(resolve, 0));

/** A finder that hands out related(1), related(2), ... and records its calls. */
function counting() {
  let n = 0;
  return vi.fn<FindRelated>(async () => related(++n));
}

function party(findRelated: FindRelated = counting()) {
  const ctx = makeRoom({ findRelated });
  const alice = guest(ctx.room, "Alice");
  ctx.room.tv.joined("tv-1");
  return { ...ctx, alice, findRelated };
}

type Ctx = ReturnType<typeof party>;

/** Ends the song on stage as if it played to the end, and the score screen too. */
async function finishSong({ room, clock }: Ctx) {
  room.deps.store.atomic(() => room.finishCurrent("completed"));
  clock.advance(15_000);
  await flush();
}

/** Alice sings VIDEO_YT to the end; the queue is then empty. */
async function aliceSings(ctx: Ctx) {
  addSong(ctx.room, ctx.alice, VIDEO_YT.id);
  ctx.clock.advance(15_000);
  await finishSong(ctx);
}

describe("Party DJ", () => {
  it("plays a song like the last one when the queue runs out", async () => {
    const ctx = party();
    await aliceSings(ctx);
    const { room, findRelated } = ctx;
    expect(findRelated).toHaveBeenCalledWith(VIDEO_YT, [VIDEO_YT]);
    expect(room.state.phase.phase).toBe("bumper");
    const item = room.current()!;
    expect(item.track.id).toBe("youtube:rel1");
    expect(item.guestId).toBe(PARTY_DJ.guestId);
    expect(item.singer.name).toBe("Party DJ");
    expect(isPartyDjItem(item)).toBe(true);
  });

  it("doesn't score its songs, and keeps playing songs like the last", async () => {
    const ctx = party();
    await aliceSings(ctx);
    const first = ctx.room.current()!;
    ctx.clock.advance(15_000);
    ctx.room.deps.store.atomic(() => ctx.room.finishCurrent("completed"));
    await flush();
    // No score screen: straight to the next pick, seeded by the DJ's own song.
    expect(ctx.room.current()?.track.id).toBe("youtube:rel2");
    expect(ctx.findRelated).toHaveBeenLastCalledWith(related(1), [
      VIDEO_YT,
      related(1),
    ]);
    expect(ctx.room.deps.store.findHistory(first.id)).toMatchObject({
      status: "completed",
      rating: null,
    });
  });

  it("gives way the moment a guest adds a song", async () => {
    const ctx = party();
    await aliceSings(ctx);
    const djItem = ctx.room.current()!;
    ctx.clock.advance(15_000); // the DJ's song is singing
    addSong(ctx.room, ctx.alice, SHORT.id);
    expect(ctx.room.state.phase.phase).toBe("bumper");
    expect(ctx.room.current()?.track.id).toBe(SHORT.id);
    expect(ctx.room.state.queue.some(isPartyDjItem)).toBe(false);
    expect(ctx.room.deps.store.findHistory(djItem.id)).toBeNull();
  });

  it("waits for a main TV and never plays before a song has", async () => {
    const findRelated = counting();
    const { room, clock } = makeRoom({ findRelated });
    const alice = guest(room, "Alice");
    addSong(room, alice, VIDEO_YT.id);
    clock.advance(15_000);
    await finishSong({ room, clock } as Ctx);
    expect(room.state.phase.phase).toBe("lobby");
    expect(findRelated).not.toHaveBeenCalled();
  });

  it("stays quiet when there's nothing related", async () => {
    const ctx = party(async () => null);
    await aliceSings(ctx);
    expect(ctx.room.state.phase.phase).toBe("lobby");
  });

  it("adds nothing when a guest's song came first during a slow search", async () => {
    let answer: (track: Track) => void = () => {};
    const ctx = party(() => new Promise(resolve => (answer = resolve)));
    await aliceSings(ctx);
    addSong(ctx.room, ctx.alice, SHORT.id);
    answer(related(1));
    await flush();
    expect(ctx.room.current()?.track.id).toBe(SHORT.id);
    expect(ctx.room.state.queue.some(isPartyDjItem)).toBe(false);
  });

  it("is a stored setting; turning it on in a quiet room plays", async () => {
    const ctx = party();
    setAutoDj(ctx.room, false);
    await aliceSings(ctx);
    expect(ctx.room.state.phase.phase).toBe("lobby");
    ctx.room.dispose();
    const after = makeRoom({ db: ctx.db }).room;
    expect(after.state.autoDj).toBe(false);
    setAutoDj(ctx.room, true);
    await flush();
    expect(ctx.room.current()?.track.id).toBe("youtube:rel1");
  });

  it("doesn't come back through the host's Stop; a guest's song drops it", async () => {
    const ctx = party();
    await aliceSings(ctx);
    playback(ctx.room, { actionId: actionId(), action: "stop" });
    expect(ctx.room.state.phase.phase).toBe("stopped");
    addSong(ctx.room, ctx.alice, SHORT.id);
    expect(ctx.room.state.queue.map(i => i.track.id)).toEqual([SHORT.id]);
    expect(ctx.room.current()?.track.id).toBe(SHORT.id);
  });

  it(`gives up after ${DJ_MAX_FAILURES} of its songs fail in a row`, async () => {
    const ctx = party();
    await aliceSings(ctx);
    for (let i = 0; i < DJ_MAX_FAILURES; i++) {
      ctx.room.deps.store.atomic(() => ctx.room.finishCurrent("failed"));
      await flush();
    }
    expect(ctx.room.state.phase.phase).toBe("lobby");
    expect(ctx.findRelated).toHaveBeenCalledTimes(DJ_MAX_FAILURES);
    setAutoDj(ctx.room, true); // the host can try again
    await flush();
    expect(ctx.room.state.phase.phase).toBe("bumper");
  });

  it(`rests after ${DJ_MAX_IN_A_ROW} of its songs with no guest song`, async () => {
    const ctx = party();
    await aliceSings(ctx);
    for (let i = 0; i < DJ_MAX_IN_A_ROW; i++) {
      expect(ctx.room.state.phase.phase).toBe("bumper");
      ctx.room.deps.store.atomic(() => ctx.room.finishCurrent("completed"));
      await flush();
    }
    expect(ctx.room.state.phase.phase).toBe("lobby");
    expect(ctx.findRelated).toHaveBeenCalledTimes(DJ_MAX_IN_A_ROW);
    await aliceSings(ctx); // a guest song gives it a full run again
    expect(ctx.room.current()?.guestId).toBe(PARTY_DJ.guestId);
  });

  it("waits for the host with autoplay off", async () => {
    const ctx = party();
    setAutoplay(ctx.room, false);
    await aliceSings(ctx);
    expect(ctx.room.state.phase.phase).toBe("lobby");
    expect(ctx.findRelated).not.toHaveBeenCalled();
  });

  it("ends its song on stage when the host turns it off", async () => {
    const ctx = party();
    await aliceSings(ctx);
    const djItem = ctx.room.current()!;
    setAutoDj(ctx.room, false);
    await flush();
    expect(ctx.room.state.phase.phase).toBe("lobby");
    expect(ctx.room.state.queue).toEqual([]);
    expect(ctx.room.deps.store.findHistory(djItem.id)?.status).toBe(
      "host-skipped"
    );
  });

  it("drops its song waiting behind the host's Stop when turned off", async () => {
    const ctx = party();
    await aliceSings(ctx);
    playback(ctx.room, { actionId: actionId(), action: "stop" });
    setAutoDj(ctx.room, false);
    expect(ctx.room.state.phase.phase).toBe("lobby");
    expect(ctx.room.state.queue).toEqual([]);
  });

  it("forgets the party when it ends", async () => {
    const ctx = party();
    await aliceSings(ctx);
    endParty(ctx.room, false);
    await flush();
    expect(ctx.room.state.phase.phase).toBe("lobby");
    expect(ctx.room.dj.seed).toBeNull();
    expect(ctx.room.dj.played).toEqual([]);
  });
});

describe("Party DJ over the socket", () => {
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
    expect(alice.latest().rules.autoDj).toBe(true);
    expect(
      await alice.call("set-auto-dj", { actionId: actionId(), on: false })
    ).toMatchObject({ code: "NOT_HOST" });
    expect(
      await admin.call("set-auto-dj", { actionId: actionId(), on: false })
    ).toEqual({ ok: true, data: null });
    await alice.waitFor(s => !s.rules.autoDj);
  });
});

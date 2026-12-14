// @vitest-environment node
// Song history the host can re-queue (#135), and GET /api/history (#52).
import type { AddressInfo } from "node:net";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { HistoryPageSchema } from "@karaoke/shared";
import { MOCK_CATALOG } from "../../packages/server/src/app.ts";
import { createHttpServer } from "../../packages/server/src/http/server.ts";
import { playbackReport } from "../../packages/server/src/room/playback.ts";
import { addSong } from "../../packages/server/src/room/queue-commands.ts";
import { requeueSong } from "../../packages/server/src/room/requeue.ts";
import { endParty } from "../../packages/server/src/room/party-commands.ts";
import { readHistory } from "../../packages/server/src/store/history.ts";
import { makeRoom, guest, LONG, SHORT } from "./helpers.ts";

/** Alice sang SHORT (it finished); Bob's LONG is on stage. */
function afterOneSong() {
  const ctx = makeRoom();
  const alice = guest(ctx.room, "Alice");
  const bob = guest(ctx.room, "Bob");
  addSong(ctx.room, alice, SHORT.id);
  addSong(ctx.room, bob, LONG.id);
  const sung = ctx.room.state.phase.currentItemId!;
  ctx.clock.advance(15_000);
  playbackReport(ctx.room, { kind: "ended", queueItemId: sung });
  ctx.clock.advance(15_000); // score, then Bob's bumper
  return { ...ctx, alice, bob, sung };
}

describe("requeue-song", () => {
  it("puts a finished song back for the same singer, at its fair place or next", () => {
    const { room, alice, bob, sung } = afterOneSong();
    addSong(room, bob, SHORT.id);
    const again = requeueSong(room, sung, false);
    expect(again).toMatchObject({ ok: true, data: { position: 2 } });
    const pending = room.state.queue.filter(i => i.status === "pending");
    expect(pending.map(i => i.guestId)).toEqual([bob, alice]);

    const next = requeueSong(room, sung, true);
    expect(next).toMatchObject({ ok: true, data: { position: 1 } });
    const first = room.state.queue.find(i => i.status === "pending")!;
    expect(first.guestId).toBe(alice);
    expect(first.track).toEqual(SHORT);
  });

  it("refuses an unknown song or a singer who has left", () => {
    const { room, sung } = afterOneSong();
    expect(requeueSong(room, "q_nothere0000", false)).toMatchObject({
      code: "ITEM_NOT_FOUND",
    });
    endParty(room, false);
    expect(requeueSong(room, sung, false)).toMatchObject({
      code: "NOT_JOINED",
      message: "Alice isn't at this party any more",
    });
  });
});

describe("history over REST", () => {
  beforeEach(() => vi.unstubAllGlobals());
  let close: (() => Promise<void>) | null = null;
  afterEach(async () => {
    await close?.();
    close = null;
  });

  it("pages newest first", () => {
    const { db, clock, room } = afterOneSong();
    clock.advance(15_000); // Bob's bumper, then his song
    playbackReport(room, {
      kind: "ended",
      queueItemId: room.state.phase.currentItemId!,
    });
    const first = readHistory(db, 1);
    expect(first.entries.map(e => e.track.id)).toEqual([LONG.id]);
    const second = readHistory(db, 1, first.nextBefore);
    expect(second).toMatchObject({ nextBefore: null });
    expect(second.entries.map(e => e.track.id)).toEqual([SHORT.id]);
  });

  it("answers GET /api/history and refuses a bad limit", async () => {
    const { db, sung } = afterOneSong();
    const server = createHttpServer({
      local: MOCK_CATALOG.search,
      history: (limit, before) => readHistory(db, limit, before),
    });
    await new Promise<void>(r => server.listen(0, r));
    close = () => new Promise(r => server.close(() => r()));
    const base = `http://localhost:${(server.address() as AddressInfo).port}`;
    const res = await fetch(`${base}/api/history?limit=5`);
    const page = HistoryPageSchema.parse(await res.json());
    expect(page.entries.map(e => e.queueItemId)).toEqual([sung]);
    expect((await fetch(`${base}/api/history?limit=0`)).status).toBe(400);
  });
});

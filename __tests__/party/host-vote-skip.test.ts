// @vitest-environment node
import { afterEach, describe, expect, it } from "vitest";
import { CONTRACT_VERSION } from "@karaoke/shared";
import { addSong } from "../../packages/server/src/room/queue-commands.ts";
import {
  hostAgreeSkip,
  skipVoteView,
  voteSkip,
} from "../../packages/server/src/room/vote-skip.ts";
import { guest, LONG, makeRoom } from "./helpers.ts";
import { actionId, startHarness, type Harness } from "./socket-harness.ts";

function singing() {
  const ctx = makeRoom();
  const alice = guest(ctx.room, "Alice");
  const others = ["Bob", "Cara", "Dan", "Eve"].map(n => guest(ctx.room, n));
  addSong(ctx.room, alice, LONG.id);
  ctx.clock.advance(15_000);
  return { ...ctx, alice, others, itemId: ctx.room.current()!.id };
}

const status = (db: ReturnType<typeof makeRoom>["db"], itemId: string) =>
  (
    db
      .prepare("SELECT status FROM history WHERE queue_item_id = ?")
      .get(itemId) as { status: string } | undefined
  )?.status;

describe("host agrees to skip", () => {
  it("a host phone's vote skips at once, without a majority", () => {
    const { db, room, others, itemId } = singing();
    voteSkip(room, others[0], itemId);
    expect(skipVoteView(room, null)).toMatchObject({ votes: 1, needed: 2 });
    expect(voteSkip(room, others[1], itemId, true)).toEqual({
      ok: true,
      data: null,
    });
    expect(room.state.phase.phase).toBe("score");
    expect(status(db, itemId)).toBe("vote-skipped");
  });

  it("a host phone still can't vote on its own song", () => {
    const { room, alice, itemId } = singing();
    expect(voteSkip(room, alice, itemId, true)).toMatchObject({
      code: "CANNOT_VOTE_OWN_SONG",
    });
    expect(room.state.phase.phase).toBe("song");
  });

  it("a host screen can't agree before any guest votes", () => {
    const { room, itemId } = singing();
    expect(hostAgreeSkip(room, itemId)).toMatchObject({
      code: "VOTING_CLOSED",
      message: "Nobody has voted to skip yet",
    });
    expect(room.state.phase.phase).toBe("song");
  });

  it("a host screen agrees for the current song only", () => {
    const { db, room, others, itemId } = singing();
    voteSkip(room, others[0], itemId);
    expect(hostAgreeSkip(room, "q_otheritem1")).toMatchObject({
      code: "VOTING_CLOSED",
    });
    expect(hostAgreeSkip(room, itemId).ok).toBe(true);
    expect(room.state.phase.phase).toBe("score");
    expect(status(db, itemId)).toBe("vote-skipped");
    expect(hostAgreeSkip(room, itemId)).toMatchObject({
      code: "VOTING_CLOSED",
    });
  });
});

describe("host agrees over the wire", () => {
  let h: Harness;
  afterEach(async () => {
    await h.close();
  });

  it("the admin screen agrees and the song is vote-skipped", async () => {
    h = await startHarness();
    const roomCode = h.party.room.state.roomCode;
    const join = async (screen: "phone" | "admin", name?: string) => {
      const c = await h.client();
      await c.call("join", {
        contractVersion: CONTRACT_VERSION,
        roomCode,
        screen,
        name,
      });
      return c;
    };
    const alice = await join("phone", "Alice");
    const bob = await join("phone", "Bob");
    await join("phone", "Cara");
    await join("phone", "Dan");
    const admin = await join("admin");
    await alice.call("add-song", { actionId: actionId(), trackId: LONG.id });
    h.clock.advance(15_000);
    const song = await bob.waitFor(s => s.skipVote !== null);
    const queueItemId = song.currentItem!.id;
    const vote = (c: typeof bob) =>
      c.call("vote-skip", { actionId: actionId(), queueItemId });

    expect(await vote(admin)).toMatchObject({ code: "NOT_JOINED" });
    await admin.call("set-pin", { pin: "1234" });
    expect(await vote(admin)).toMatchObject({ code: "VOTING_CLOSED" });
    expect(await vote(bob)).toMatchObject({ ok: true });
    const seen = await admin.waitFor(s => (s.skipVote?.votes ?? 0) === 1);
    expect(seen.skipVote).toMatchObject({ votes: 1, needed: 2 });
    expect(seen.phase.phase).toBe("song");

    expect(await vote(admin)).toEqual({ ok: true, data: null });
    // Vote-skipped songs are rated (host skips aren't).
    const score = await admin.waitFor(s => s.phase.phase === "score");
    expect(score.lastScore?.queueItemId).toBe(queueItemId);
  });
});

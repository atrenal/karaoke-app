// @vitest-environment node
import { createServer } from "node:http";
import { describe, expect, it, vi } from "vitest";
import type { Track } from "@karaoke/shared";
import { createParty } from "../../packages/server/src/app.ts";
import { Songbook } from "../../packages/server/src/catalog/songbook.ts";
import { readConfig } from "../../packages/server/src/config.ts";
import { openDb } from "../../packages/server/src/store/db.ts";
import { addSong } from "../../packages/server/src/room/queue-commands.ts";
import { FakeClock, VIDEO_YT, guest, makeRoom } from "./helpers.ts";

const video = (id: string, title: string, artist = "Karaoke Hits"): Track => ({
  ...VIDEO_YT,
  id: `youtube:${id}`,
  sourceId: id,
  title,
  artist,
});

describe("songbook", () => {
  it("finds queued YouTube songs by any words of their name, most added first", () => {
    let now = 1;
    const book = new Songbook(openDb(":memory:"), () => now++);
    const queen = video("aaaaaaaaaaa", "Bohemian Rhapsody (Karaoke)", "Queen");
    const abba = video("bbbbbbbbbbb", "Dancing Queen (Karaoke)", "ABBA");
    book.remember(queen);
    book.remember(abba);
    book.remember(abba);
    book.remember({ ...queen, source: "mock" as never, id: "mock:x" });
    expect(book.search("queen", 10).map(t => t.title)).toEqual([
      abba.title,
      queen.title,
    ]);
    expect(book.search("rhapsody QUEEN", 10)).toEqual([queen]);
    expect(book.search("100%", 10)).toEqual([]);
    expect(book.search("", 1)).toEqual([abba]);
    expect(book.resolve(queen.id)).toEqual(queen);
    expect(book.resolve("youtube:none")).toBeUndefined();
  });

  it("is told about every song that joins the queue", () => {
    const { room } = makeRoom();
    const queued = vi.fn();
    (room.deps as { onQueued?: (t: Track) => void }).onQueued = queued;
    addSong(room, guest(room, "Alice"), VIDEO_YT.id);
    expect(queued).toHaveBeenCalledWith(VIDEO_YT);
  });

  it("puts songs queued by link into the party's search and resolves them later", async () => {
    const party = createParty({
      config: readConfig({ KARAOKE_DB: ":memory:" }),
      httpServer: createServer(),
      clock: new FakeClock(),
    });
    const song = video("ccccccccccc", "Never Gonna Give You Up (Karaoke)");
    expect(party.catalog.resolve(song.id)).toBeUndefined();
    party.catalog.queued!(song);
    expect(party.catalog.search("never gonna", 5)[0]).toEqual(song);
    expect(party.catalog.resolve(song.id)).toEqual(song);
    await party.close();
  });
});

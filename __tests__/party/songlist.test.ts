// @vitest-environment node
// The song catalog: a text file of popular songs, indexed into SQLite, browsed by
// language and decade and searched by title or artist (GET /api/songs).
import { mkdtempSync, rmSync, utimesSync, writeFileSync } from "node:fs";
import type { IncomingMessage, ServerResponse } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { gzipSync } from "node:zlib";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  SongListQuerySchema,
  SongListResultSchema,
  karaokeQuery,
} from "@karaoke/shared";
import {
  SongList,
  ftsQuery,
  toEntry,
} from "../../packages/server/src/catalog/songlist.ts";
import {
  createSongsRoute,
  songListResult,
} from "../../packages/server/src/catalog/songlist-route.ts";
import { songValues } from "../../packages/server/src/catalog/songlist-import.ts";
import { handlePartyRoute } from "../../packages/server/src/http/routes.ts";
import { readConfig } from "../../packages/server/src/config.ts";
import { setSongCatalog } from "../../packages/server/src/room/soundboard.ts";
import { loadRoom } from "../../packages/server/src/store/load.ts";
import { makeRoom } from "./helpers.ts";

const HEADER =
  "id\ttitle\tartist\tyear\tduration\tlanguage\tpopularity\tgenres\talbum\texplicit";
const ROWS = [
  "a1\tBohemian Rhapsody\tQueen\t1975\t354\ten\t90\tclassic rock\tA Night at the Opera\t0",
  "a2\tDynamite\tBTS\t2020\t199\tko\t88\tk-pop\tBE\t0",
  "a3\tマリーゴールド\tあいみょん\t2018\t304\tja\t80\tj-pop\t\t0",
  "a4\tBuwan\tJuan Karlos\t2017\t240\tfil\t75\topm;pinoy rock\tBuwan\t0",
  "a5\tDon't Stop Me Now\tQueen\t1978\t209\ten\t70\tclassic rock\tJazz\t0",
  "a6\tJe veux\tZaz\t2010\t217\tfr\t60\t\t\t0",
  "\tNo title here\tNobody\t2000\t100\ten\t1\t\t\t0",
];

const query = (q: Record<string, string> = {}) => SongListQuerySchema.parse(q);

describe("song catalog", () => {
  let dir: string;
  let source: string;
  let list: SongList;

  beforeEach(async () => {
    dir = mkdtempSync(join(tmpdir(), "songs-"));
    source = join(dir, "songs.tsv");
    writeFileSync(source, [HEADER, ...ROWS].join("\n") + "\n");
    list = new SongList({
      source,
      indexPath: join(dir, "index.db"),
      inline: true,
    });
    await list.start();
  });

  afterEach(() => {
    list.close();
    rmSync(dir, { recursive: true, force: true });
  });

  it("indexes the file and browses it most popular first", () => {
    expect(list.state).toBe("ready");
    expect(list.size).toBe(7);
    const page = list.query(query({ limit: "2" }));
    expect(page.songs.map(s => s.title)).toEqual([
      "Bohemian Rhapsody",
      "Dynamite",
    ]);
    expect(page.more).toBe(true);
    expect(page.songs[0]).toMatchObject({
      artist: "Queen",
      year: 1975,
      durationSec: 354,
      language: "en",
      genres: ["classic rock"],
      explicit: false,
    });
  });

  it("filters by language and decade, and pages", () => {
    const fil = list.query(query({ lang: "fil" }));
    expect(fil.songs.map(s => s.title)).toEqual(["Buwan"]);
    expect(fil.songs[0].genres).toEqual(["opm", "pinoy rock"]);
    const other = list.query(query({ lang: "other" }));
    expect(other.songs.map(s => s.title)).toEqual(["Je veux"]);
    const seventies = list.query(query({ decade: "1970" }));
    expect(seventies.songs.map(s => s.id)).toEqual(["a1", "a5"]);
    const second = list.query(query({ decade: "1970", offset: "1" }));
    expect(second.songs.map(s => s.id)).toEqual(["a5"]);
    expect(second.more).toBe(false);
  });

  it("searches title and artist by word prefixes, and Japanese by substring", () => {
    const queen = list.query(query({ q: "queen don" }));
    expect(queen.songs.map(s => s.title)).toEqual(["Don't Stop Me Now"]);
    expect(list.query(query({ q: "bohem" })).songs).toHaveLength(1);
    expect(list.query(query({ q: "ゴール" })).songs[0].artist).toBe(
      "あいみょん"
    );
    expect(list.query(query({ q: "マ" })).songs).toHaveLength(1);
    expect(list.query(query({ q: "%" })).songs).toEqual([]);
    expect(list.query(query({ q: '"*' })).songs).toEqual([]);
  });

  it("reuses the index until the file changes", async () => {
    const again = new SongList({
      source,
      indexPath: join(dir, "index.db"),
      inline: true,
    });
    await again.start();
    expect(again.size).toBe(7);
    again.close();
    writeFileSync(source, [HEADER, ROWS[1]].join("\n"));
    utimesSync(source, new Date(), new Date(Date.now() + 5000));
    list.close();
    const changed = new SongList({
      source,
      indexPath: join(dir, "index.db"),
      inline: true,
    });
    await changed.start();
    expect(changed.size).toBe(1);
    changed.close();
  });

  it("reads gzipped files", async () => {
    const gz = join(dir, "songs.tsv.gz");
    writeFileSync(gz, gzipSync([HEADER, ROWS[3]].join("\n")));
    const zipped = new SongList({
      source: gz,
      indexPath: join(dir, "gz.db"),
      inline: true,
    });
    await zipped.start();
    expect(zipped.query(query()).songs[0].title).toBe("Buwan");
    zipped.close();
  });

  it("answers GET /api/songs, and says why when there are no songs", () => {
    const send = (url: string, enabled = true) => {
      let status = 0;
      let body = "";
      const res = {
        writeHead: (s: number) => (status = s),
        end: (b: string) => (body = b),
      } as unknown as ServerResponse;
      const req = { url, method: "GET" } as IncomingMessage;
      handlePartyRoute(req, res, {
        local: () => [],
        songs: q => ({ status: 200, body: songListResult(list, enabled, q) }),
      });
      return { status, body: JSON.parse(body) };
    };
    const ok = send("/api/songs?q=dynamite");
    expect(ok.status).toBe(200);
    const result = SongListResultSchema.parse(ok.body);
    expect(result).toMatchObject({ status: "ready", size: 7, more: false });
    expect(result.songs[0].artist).toBe("BTS");
    expect(send("/api/songs", false).body.status).toBe("off");
    expect(send("/api/songs?limit=0").status).toBe(400);
    const none = new SongList({ source: null, indexPath: join(dir, "x.db") });
    expect(songListResult(none, true, query()).status).toBe("missing");
    expect(none.available).toBe(false);
  });
});

describe("song catalog failures", () => {
  let dir: string;
  const logs: string[] = [];
  const log = (m: string) => logs.push(m);
  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), "songs-bad-"));
    logs.length = 0;
  });
  afterEach(() => rmSync(dir, { recursive: true, force: true }));

  const listFor = (content: string | Buffer, name = "songs.tsv") => {
    const source = join(dir, name);
    writeFileSync(source, content);
    return new SongList({
      source,
      indexPath: join(dir, "index.db"),
      inline: true,
      log,
    });
  };

  it("leaves the catalog unavailable for an empty file or a wrong header", async () => {
    for (const content of ["", HEADER + "\n", "a\tb\n1\t2\n"]) {
      const list = listFor(content);
      await list.start();
      expect(list.state).toBe("missing");
      list.close();
    }
    expect(logs.join("\n")).toMatch(/no songs/);
    expect(logs.join("\n")).toMatch(/title and artist/);
  });

  it("survives a corrupt gzip file and keeps the last good index", async () => {
    const good = listFor([HEADER, ROWS[0]].join("\n"));
    await good.start();
    good.close();
    const bad = listFor(Buffer.from("not gzip at all"), "songs.tsv.gz");
    await bad.start();
    expect(bad.state).toBe("ready");
    expect(bad.size).toBe(1);
    expect(logs.join("\n")).toMatch(/last good file/);
    bad.close();
  });

  it("says when SONG_CATALOG names no file", () => {
    const list = new SongList({
      source: join(dir, "nope.tsv"),
      indexPath: join(dir, "index.db"),
      log,
    });
    expect(list.available).toBe(false);
    expect(logs[0]).toMatch(/No song catalog/);
  });

  it("clamps damaged values and skips rows that can't be songs", async () => {
    const long = "x".repeat(200);
    const list = listFor(
      [HEADER, `${long}\tT\tA\t99999\t-5\ten\t-3\t\t\t0`].join("\n")
    );
    await list.start();
    const [song] = list.query(query()).songs;
    expect(song).toMatchObject({
      year: null,
      durationSec: null,
      popularity: 0,
    });
    expect(song.id).toHaveLength(64);
    list.close();
    expect(
      toEntry({ rank: 1, id: "", title: "", artist: "" } as never)
    ).toBeNull();
  });

  it("indexes in a worker thread", async () => {
    const source = join(dir, "songs.tsv");
    writeFileSync(source, [HEADER, ...ROWS].join("\n"));
    const list = new SongList({ source, indexPath: join(dir, "w.db"), log });
    await list.start();
    expect(list.state).toBe("ready");
    expect(list.size).toBe(7);
    list.close();
  });

  it("rate limits each address and answers 500 when a query throws", () => {
    let now = 0;
    const list = {
      available: true,
      state: "ready",
      size: 1,
      query: () => {
        throw new Error("disk gone");
      },
    } as unknown as SongList;
    const route = createSongsRoute({
      list,
      enabled: () => true,
      now: () => now,
      log,
    });
    expect(route(query(), "a").status).toBe(500);
    expect(logs.at(-1)).toMatch(/disk gone/);
    for (let i = 1; i < 90; i++) route(query(), "a");
    expect(route(query(), "a").status).toBe(429);
    expect(route(query(), "b").status).toBe(500);
    now += 60_000;
    expect(route(query(), "a").status).toBe(500);
  });
});

describe("song catalog pieces", () => {
  it("skips lines without a title or artist and clamps values", () => {
    expect(songValues({ title: "", artist: "A" }, 1)).toBeNull();
    const values = songValues(
      { title: "T", artist: "A", year: "1999", popularity: "300" },
      3
    );
    expect(values).toEqual([
      3,
      "row3",
      "T",
      "A",
      1999,
      1990,
      null,
      "other",
      100,
      "",
      "",
      0,
    ]);
  });

  it("builds prefix queries and karaoke video searches", () => {
    expect(ftsQuery('queen "bo')).toBe('"queen"* "bo"*');
    expect(karaokeQuery({ title: "Dynamite", artist: "BTS, Someone" })).toBe(
      "BTS Dynamite karaoke"
    );
  });

  it("finds the catalog file by the database, or none in memory", () => {
    // Nothing by that database: the starter that ships with the app, if any.
    const starter = readConfig({ KARAOKE_DB: "/nowhere/k.db" }).songCatalog;
    expect(starter === null || starter.endsWith("catalog/songs.tsv.gz")).toBe(
      true
    );
    expect(readConfig({ KARAOKE_DB: ":memory:" }).songCatalog).toBeNull();
    expect(readConfig({ SONG_CATALOG: "/x/songs.tsv" }).songCatalog).toBe(
      "/x/songs.tsv"
    );
    expect(readConfig({ SONG_CATALOG: "" }).songCatalog).toBeNull();
    expect(readConfig({ KARAOKE_DB: "/p/k.db" }).songCatalogIndex).toBe(
      "/p/song-catalog.db"
    );
  });

  it("is on by default; the host's switch is remembered", () => {
    const { db, room } = makeRoom();
    expect(room.state.songCatalog).toBe(true);
    expect(setSongCatalog(room, false)).toEqual({ ok: true, data: null });
    expect(loadRoom(db).meta.songCatalog).toBe(false);
  });
});

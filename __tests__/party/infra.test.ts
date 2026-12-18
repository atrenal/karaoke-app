// @vitest-environment node
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import {
  CROWD_BASELINE_START,
  PARTY_RULES,
  PHASE_DURATIONS_MS,
  TrackSchema,
  gradeFor,
} from "@karaoke/shared";
import {
  ACTION_REUSED,
  ActionCache,
  canonicalJson,
} from "../../packages/server/src/net/action-cache.ts";
import { readConfig, scaledGraceMs } from "../../packages/server/src/config.ts";
import {
  MOCK_TRACKS,
  resolveMockTrack,
  searchMockTracks,
} from "../../packages/server/src/catalog/mock.ts";
import {
  hashString,
  messageFor,
  rateSong,
} from "../../packages/server/src/room/scoring.ts";
import {
  migrate,
  openDb,
  MIGRATIONS,
  schemaVersion,
  transaction,
} from "../../packages/server/src/store/db.ts";
import { loadRoom } from "../../packages/server/src/store/repo.ts";
import { makeRoom, guest, SHORT } from "./helpers.ts";
import { addSong } from "../../packages/server/src/room/queue-commands.ts";

describe("config", () => {
  it("defaults everything", () => {
    expect(readConfig({})).toEqual({
      port: 3000,
      dbPath: "data/karaoke.db",
      perSingerLimit: PARTY_RULES.perSingerLimit,
      bumperMs: PHASE_DURATIONS_MS.bumper,
      scoreMs: PHASE_DURATIONS_MS.score,
      timeScale: 1,
      adminPinHash: null,
      roomCode: null,
      youtubeApiKey: null,
      publicUrl: null,
      ytdlpPath: "yt-dlp",
      videoDir: "data/videos",
      videoCacheBytes: 2048 * 1024 * 1024,
      // The starter catalog ships with the app (a full one in data/ wins).
      songCatalog: readConfig({}).songCatalog,
      songCatalogIndex: "data/song-catalog.db",
    });
    expect(
      readConfig({
        YTDLP_PATH: " ",
        KARAOKE_DB: "/data/k.db",
        VIDEO_CACHE_MB: "10",
      })
    ).toMatchObject({
      ytdlpPath: null,
      videoDir: "/data/videos",
      videoCacheBytes: 10 * 1024 * 1024,
    });
  });

  it("reads env, scaling timers, ignoring junk", () => {
    const c = readConfig({
      PORT: "8080",
      KARAOKE_DB: "/tmp/x.db",
      PER_SINGER_LIMIT: "5",
      NEXT_SONG_DURATION: "10000",
      RATING_ANIMATION_DURATION: "abc",
      KARAOKE_TIME_SCALE: "0.1",
      ADMIN_PIN_HASH: " scrypt$1 ",
    });
    expect(c).toMatchObject({
      port: 8080,
      dbPath: "/tmp/x.db",
      perSingerLimit: 5,
      bumperMs: 1000,
      scoreMs: PHASE_DURATIONS_MS.score * 0.1,
      adminPinHash: "scrypt$1",
    });
    expect(scaledGraceMs(c)).toBe(3000);
    expect(
      readConfig({ KARAOKE_TIME_SCALE: "-1", PER_SINGER_LIMIT: "2.5" })
    ).toMatchObject({ timeScale: 1, perSingerLimit: 0 });
    expect(
      readConfig({ PER_SINGER_LIMIT: "0", NEXT_SONG_DURATION: "0" })
    ).toMatchObject({ perSingerLimit: 0, bumperMs: 0 });
  });

  it("keeps PORT a real TCP port", () => {
    expect(readConfig({ PORT: "65535" }).port).toBe(65535);
    expect(readConfig({ PORT: "65536" }).port).toBe(3000);
    expect(readConfig({ PORT: "0" }).port).toBe(3000);
  });
});

let dir: string | null = null;
afterEach(() => {
  if (dir) rmSync(dir, { recursive: true, force: true });
  dir = null;
});

describe("store", () => {
  it("creates a WAL database file with migrations applied once", () => {
    dir = mkdtempSync(join(tmpdir(), "party-"));
    const path = join(dir, "nested", "k.db");
    const db = openDb(path);
    expect(db.prepare("PRAGMA journal_mode").get()).toEqual({
      journal_mode: "wal",
    });
    expect(schemaVersion(db)).toBe(MIGRATIONS.length);
    migrate(db);
    expect(schemaVersion(db)).toBe(MIGRATIONS.length);
    db.close();
  });

  it("runs later migrations in order", () => {
    const db = openDb(":memory:");
    migrate(db, [...MIGRATIONS, "CREATE TABLE extra (x)"]);
    expect(schemaVersion(db)).toBe(MIGRATIONS.length + 1);
    expect(db.prepare("SELECT count(*) AS n FROM extra").get()).toEqual({
      n: 0,
    });
  });

  it("rolls back a failed transaction", () => {
    const db = openDb(":memory:");
    expect(() =>
      transaction(db, () => {
        db.prepare("INSERT INTO meta (key, value) VALUES ('a', 'b')").run();
        throw new Error("boom");
      })
    ).toThrow("boom");
    expect(db.prepare("SELECT COUNT(*) AS n FROM meta").get()).toEqual({
      n: 0,
    });
  });

  it("drops queue rows that no longer match the contract", () => {
    const { db, room } = makeRoom();
    addSong(room, guest(room, "A"), SHORT.id);
    db.prepare('UPDATE queue_items SET track = \'{"id":"jellyfin:1"}\'').run();
    expect(loadRoom(db).queue).toEqual([]);
  });
});

describe("ActionCache", () => {
  const ok1 = { ok: true as const, data: 1 };
  const key = (
    identity: string,
    actionId = "act_00000001",
    event = "skip"
  ) => ({
    identity,
    event,
    actionId,
  });

  it("remembers replies per identity and event within the window", () => {
    const cache = new ActionCache(openDb(":memory:"), 1000, 2);
    cache.set(key("a"), "{}", ok1, 0);
    expect(cache.get(key("a"), "{}", 500)).toEqual(ok1);
    expect(cache.get(key("b"), "{}", 500)).toBeUndefined();
    expect(
      cache.get(key("a", undefined, "add-song"), "{}", 500)
    ).toBeUndefined();
    expect(cache.get(key("a"), "{}", 1000)).toBeUndefined();
  });

  it("refuses the same actionId with a different payload", () => {
    const cache = new ActionCache(openDb(":memory:"), 1000, 2);
    cache.set(key("a"), '{"x":1}', ok1, 0);
    expect(cache.get(key("a"), '{"x":2}', 10)).toBe(ACTION_REUSED);
  });

  it("keeps at most N per identity and evicts stale entries", () => {
    const cache = new ActionCache(openDb(":memory:"), 1000, 2);
    for (const [id, at] of [
      ["1", 0],
      ["2", 10],
      ["3", 20],
    ] as const) {
      cache.set(key("a", `act_0000000${id}`), "{}", ok1, at);
    }
    cache.set(key("b"), "{}", ok1, 25);
    expect(cache.get(key("a", "act_00000001"), "{}", 30)).toBeUndefined();
    expect(cache.get(key("a", "act_00000002"), "{}", 30)).toEqual(ok1);
    expect(cache.get(key("b"), "{}", 30)).toEqual(ok1);
    cache.set(key("a", "act_00000004"), "{}", ok1, 1500);
    expect(cache.get(key("a", "act_00000003"), "{}", 1500)).toBeUndefined();
    expect(cache.get(key("b"), "{}", 1500)).toBeUndefined();
  });

  it("never remembers failures a retry could change", () => {
    const cache = new ActionCache(openDb(":memory:"), 1000, 2);
    for (const code of ["RATE_LIMITED", "INTERNAL", "NOT_JOINED", "NOT_HOST"]) {
      cache.set(key("a"), "{}", { ok: false, code, message: "" } as never, 0);
      expect(cache.get(key("a"), "{}", 1)).toBeUndefined();
    }
    const final = {
      ok: false as const,
      code: "ITEM_NOT_FOUND" as const,
      message: "",
    };
    cache.set(key("a"), "{}", final, 0);
    expect(cache.get(key("a"), "{}", 1)).toEqual(final);
  });

  it("survives reopening the database", () => {
    dir = mkdtempSync(join(tmpdir(), "party-"));
    const path = join(dir, "k.db");
    const first = openDb(path);
    new ActionCache(first).set(key("a"), "{}", ok1, 0);
    first.close();
    const again = openDb(path);
    expect(new ActionCache(again).get(key("a"), "{}", 1)).toEqual(ok1);
    again.close();
  });

  it("compares payloads with their keys sorted", () => {
    expect(canonicalJson({ b: 1, a: { d: [2, { f: 1, e: 0 }], c: 3 } })).toBe(
      '{"a":{"c":3,"d":[2,{"e":0,"f":1}]},"b":1}'
    );
  });
});

describe("mock catalog", () => {
  it("has valid, unique tracks", () => {
    for (const t of MOCK_TRACKS) expect(TrackSchema.parse(t)).toEqual(t);
    expect(new Set(MOCK_TRACKS.map(t => t.id)).size).toBe(MOCK_TRACKS.length);
    expect(resolveMockTrack(MOCK_TRACKS[0].id)).toBe(MOCK_TRACKS[0]);
    expect(resolveMockTrack("mock:missing")).toBeUndefined();
  });

  it("searches title, artist and album", () => {
    expect(searchMockTracks("neon").map(t => t.title)).toEqual(["Neon Nights"]);
    expect(searchMockTracks("SOUNDCHECK")).toHaveLength(2);
    expect(searchMockTracks("test tones")).toHaveLength(2);
    expect(searchMockTracks("  ", 3)).toHaveLength(3);
  });
});

describe("scoring", () => {
  it("scores the crowd's reaction against the party's baseline", () => {
    const base = CROWD_BASELINE_START;
    const a = rateSong("q_aaaaaaaa", base.level, base, false);
    expect(rateSong("q_aaaaaaaa", base.level, base, false)).toEqual(a);
    expect(a.score).toBe(75);
    expect(a.grade).toBe(gradeFor(a.score));
    expect(rateSong("q_aaaaaaaa", 2 * base.level, base, false).score).toBe(94);
    // The same reaction is worth less in a louder party.
    const loud = { songs: 5, level: 3 * base.level };
    expect(rateSong("q_aaaaaaaa", base.level, loud, false).score).toBe(37);
  });

  it("gives no score without a reaction, and penalizes vote skips, clamped at 0", () => {
    const base = CROWD_BASELINE_START;
    expect(rateSong("q_bbbbbbbb", 0, base, false)).toEqual({
      grade: "F",
      score: 0,
      message: "No cheers, no score! Make some noise for the next one.",
    });
    const full = rateSong("q_bbbbbbbb", base.level, base, false).score;
    expect(rateSong("q_bbbbbbbb", base.level, base, true).score).toBe(
      full - 15
    );
    expect(rateSong("q_bbbbbbbb", 0.1, base, true).score).toBe(0);
  });

  it("picks messages by grade letter", () => {
    expect(messageFor("A+", 0)).toBe("Absolute superstar!");
    expect(messageFor("F", 0.99)).toBe("Points for courage!");
    expect(hashString("")).toBe(5381);
  });
});

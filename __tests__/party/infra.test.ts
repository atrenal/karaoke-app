// @vitest-environment node
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import {
  PARTY_RULES,
  PHASE_DURATIONS_MS,
  TrackSchema,
  gradeFor,
} from "@karaoke/shared";
import { ActionCache } from "../../packages/server/src/net/action-cache.ts";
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
      scoreMs: 1500,
      adminPinHash: "scrypt$1",
    });
    expect(scaledGraceMs(c)).toBe(3000);
    expect(
      readConfig({ KARAOKE_TIME_SCALE: "-1", PER_SINGER_LIMIT: "2.5" })
    ).toMatchObject({ timeScale: 1, perSingerLimit: 3 });
  });
});

describe("store", () => {
  let dir: string | null = null;
  afterEach(() => {
    if (dir) rmSync(dir, { recursive: true, force: true });
    dir = null;
  });

  it("creates a WAL database file with migrations applied once", () => {
    dir = mkdtempSync(join(tmpdir(), "party-"));
    const path = join(dir, "nested", "k.db");
    const db = openDb(path);
    expect(db.prepare("PRAGMA journal_mode").get()).toEqual({
      journal_mode: "wal",
    });
    expect(schemaVersion(db)).toBe(1);
    migrate(db);
    expect(schemaVersion(db)).toBe(1);
    db.close();
  });

  it("runs later migrations in order", () => {
    const db = openDb(":memory:");
    migrate(
      db,
      ["", "CREATE TABLE extra (x)"].map((m, i) => (i === 0 ? "SELECT 1" : m))
    );
    expect(schemaVersion(db)).toBe(2);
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
  it("remembers replies per client within the window", () => {
    const cache = new ActionCache(1000, 2);
    const reply = { ok: true as const, data: 1 };
    cache.set("a", "x", reply, 0);
    expect(cache.get("a", "x", 500)).toBe(reply);
    expect(cache.get("b", "x", 500)).toBeUndefined();
    expect(cache.get("a", "x", 1000)).toBeUndefined();
  });

  it("keeps at most N per client and evicts stale entries", () => {
    const cache = new ActionCache(1000, 2);
    const r = { ok: true as const, data: null };
    cache.set("a", "1", r, 0);
    cache.set("a", "2", r, 10);
    cache.set("a", "3", r, 20);
    expect(cache.get("a", "1", 30)).toBeUndefined();
    expect(cache.get("a", "2", 30)).toBe(r);
    cache.set("a", "4", r, 1500);
    expect(cache.get("a", "3", 1500)).toBeUndefined();
    expect(cache.get("a", "4", 1500)).toBe(r);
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
  it("is deterministic per queue item and within bounds", () => {
    const a = rateSong("q_aaaaaaaa", 1, 0, false);
    expect(rateSong("q_aaaaaaaa", 1, 0, false)).toEqual(a);
    expect(a.score).toBeGreaterThanOrEqual(70);
    expect(a.grade).toBe(gradeFor(a.score));
    expect(rateSong("q_aaaaaaaa", 1, 18, false).score).toBe(
      Math.min(100, Math.round(a.score + 18))
    );
  });

  it("penalizes vote skips and partial songs, clamped at 0", () => {
    const full = rateSong("q_bbbbbbbb", 1, 0, false).score;
    expect(rateSong("q_bbbbbbbb", 1, 0, true).score).toBe(full - 15);
    expect(rateSong("q_bbbbbbbb", 0, 0, true).score).toBe(full - 40);
    expect(rateSong("q_bbbbbbbb", -5, -200, true).score).toBe(0);
  });

  it("picks messages by grade letter", () => {
    expect(messageFor("A+", 0)).toBe("Absolute superstar!");
    expect(messageFor("F", 0.99)).toBe("Points for courage!");
    expect(hashString("")).toBe(5381);
  });
});

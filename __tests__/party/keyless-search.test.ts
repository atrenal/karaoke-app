// @vitest-environment node
// YouTube search without an API key: yt-dlp, opt-in, and only when there's no key.
import { createServer } from "node:http";
import { fileURLToPath } from "node:url";
import { describe, expect, it, vi } from "vitest";
import { RoomSnapshotSchema } from "@karaoke/shared";
import { createParty } from "../../packages/server/src/app.ts";
import { readConfig } from "../../packages/server/src/config.ts";
import {
  NOTICES,
  YouTubeSource,
} from "../../packages/server/src/catalog/youtube.ts";
import { YouTubeError } from "../../packages/server/src/catalog/youtube-api.ts";
import { createRemoteSearch } from "../../packages/server/src/catalog/remote-search.ts";
import {
  createYtDlpSearch,
  parseSearchOutput,
  searchArgs,
  type KeylessSearch,
} from "../../packages/server/src/catalog/ytdlp-search.ts";
import type { VideoFetcher } from "../../packages/server/src/media/video-cache.ts";
import { setKeylessSearch } from "../../packages/server/src/room/fallback.ts";
import { joinGuest } from "../../packages/server/src/room/guests.ts";
import { buildSnapshot } from "../../packages/server/src/room/snapshot.ts";
import { loadRoom } from "../../packages/server/src/store/repo.ts";
import { openDb } from "../../packages/server/src/store/db.ts";
import { makeRoom } from "./helpers.ts";

const FAKE = fileURLToPath(
  new URL("./fixtures/fake-yt-dlp.mjs", import.meta.url)
);
const ID = "dQw4w9WgXcQ";

function ytdlp(timeoutMs?: number) {
  return createYtDlpSearch({ bin: FAKE, enabled: () => true, timeoutMs });
}

describe("yt-dlp search", () => {
  it("asks for a karaoke search, with the query after --", () => {
    expect(searchArgs("abba")).toEqual([
      "--ignore-config",
      "--no-cache-dir",
      "--flat-playlist",
      "--dump-json",
      "--no-warnings",
      "--",
      "ytsearch15:abba karaoke",
    ]);
    expect(searchArgs("ABBA Karaoke").at(-1)).toBe("ytsearch15:ABBA Karaoke");
  });

  it("keeps songs and drops Shorts, streams and over-long videos", async () => {
    const tracks = await ytdlp().search("queen");
    expect(tracks.map(t => t.sourceId)).toEqual([ID, "echoEEEEEEE"]);
    expect(tracks[0]).toMatchObject({
      id: `youtube:${ID}`,
      artist: "Queen",
      title: "Bohemian Rhapsody",
      album: "Sing King",
      durationSec: 355,
      kind: "video",
    });
    // No channel: the uploader sings; durations are whole seconds.
    expect(tracks[1]).toMatchObject({ artist: "Echo", durationSec: 200 });
  });

  it("passes a query starting with - as a search term", async () => {
    const tracks = await ytdlp().search("-rf --exec boom");
    expect(tracks.at(-1)?.title).toBe("-rf --exec boom karaoke");
  });

  it("fails on a timeout, a crash or output it can't read", async () => {
    await expect(ytdlp(300).search("slow")).rejects.toThrow(/longer than/);
    await expect(ytdlp().search("crash")).rejects.toThrow(YouTubeError);
    await expect(ytdlp().search("broken")).rejects.toThrow(/unexpected/);
    const missing = createYtDlpSearch({
      bin: "no-such-yt-dlp",
      enabled: () => true,
    });
    await expect(missing.search("x")).rejects.toMatchObject({ kind: "search" });
  });

  it("keeps at most 15 results", () => {
    const lines = Array.from({ length: 40 }, (_, i) =>
      JSON.stringify({
        id: `v${String(i).padStart(10, "0")}`,
        title: "A - B",
        duration: 100,
      })
    );
    expect(parseSearchOutput(lines.join("\n"))).toHaveLength(15);
  });

  it("skips junk lines and repeats, and finds nothing in nothing", () => {
    const line = JSON.stringify({ id: ID, title: "A - B", duration: 100 });
    expect(
      parseSearchOutput(`${line}\nnot json\n${line}\nnull\n`)
    ).toHaveLength(1);
    expect(parseSearchOutput("")).toEqual([]);
  });
});

function source(opts: { apiKey?: string; on?: boolean; fail?: boolean }) {
  const db = openDb(":memory:");
  const log = vi.fn();
  const fetch = vi.fn(async () => new Response("{}", { status: 500 }));
  const search = vi.fn(async (q: string) => {
    if (opts.fail) throw new YouTubeError("search", "yt-dlp search failed");
    return ytdlp().search(q);
  });
  const keyless: KeylessSearch = { enabled: () => opts.on ?? true, search };
  const yt = new YouTubeSource({
    db,
    apiKey: opts.apiKey ?? null,
    now: () => 1_000,
    fetch: fetch as unknown as typeof globalThis.fetch,
    log,
    keyless,
  });
  return { yt, search, fetch, log };
}

describe("searches running at once", () => {
  it("caps yt-dlp for the whole party, whoever searches", async () => {
    let running = 0;
    let most = 0;
    const exec = vi.fn(async () => {
      most = Math.max(most, ++running);
      await new Promise(r => setTimeout(r, 20));
      running--;
      return { error: null, stdout: "" };
    });
    const youtube = new YouTubeSource({
      db: openDb(":memory:"),
      apiKey: null,
      now: () => 1_000,
      keyless: createYtDlpSearch({
        bin: "yt-dlp",
        enabled: () => true,
        exec,
        limits: { running: 2, waiting: 1 },
      }),
    });
    const remote = createRemoteSearch({
      youtube,
      local: () => [],
      isMember: () => true,
      now: () => 1_000,
    });
    const replies = await Promise.all(
      ["a", "b", "c", "d"].map(who =>
        remote({ query: `song ${who}`, limit: 10, token: who, address: who })
      )
    );
    expect(most).toBe(2);
    expect(exec).toHaveBeenCalledTimes(3);
    expect(replies.map(r => r.status)).toEqual([200, 200, 200, 200]);
    expect(replies.at(-1)!.body).toMatchObject({ notice: NOTICES.unavailable });
  });
});

describe("the YouTube source without a key", () => {
  it("keeps the no-key notice while the host hasn't switched it on", async () => {
    const { yt, search } = source({ on: false });
    expect(await yt.search("abba", 10)).toEqual({
      tracks: [],
      notice: NOTICES.noKey,
    });
    expect(search).not.toHaveBeenCalled();
  });

  it("searches with yt-dlp, caches, and shares a search in flight", async () => {
    const { yt, search } = source({});
    const [a, b] = await Promise.all([
      yt.search("Queen", 10),
      yt.search("queen ", 1),
    ]);
    expect(a.tracks).toHaveLength(2);
    expect(b.tracks).toHaveLength(1);
    expect((await yt.search("QUEEN", 10)).tracks).toEqual(a.tracks);
    expect(search).toHaveBeenCalledTimes(1);
    expect(yt.resolve(`youtube:${ID}`)?.title).toBe("Bohemian Rhapsody");
  });

  it("lets an API key win", async () => {
    const { yt, search, fetch } = source({ apiKey: "key" });
    await yt.search("abba", 10);
    expect(fetch).toHaveBeenCalled();
    expect(search).not.toHaveBeenCalled();
  });

  it("takes over while the API's quota rests", async () => {
    const { yt, search, fetch } = source({ apiKey: "key" });
    fetch.mockImplementation(
      async () =>
        new Response(
          JSON.stringify({ error: { errors: [{ reason: "quotaExceeded" }] } }),
          { status: 403 }
        )
    );
    expect(await yt.search("abba", 10)).toMatchObject({
      notice: NOTICES.quota,
    });
    expect((await yt.search("queen", 10)).tracks).toHaveLength(2);
    expect(search).toHaveBeenCalledTimes(1);
  });

  it("tells the guest to paste a link, and logs the failure once", async () => {
    const { yt, log } = source({ fail: true });
    for (const q of ["one", "two"]) {
      expect(await yt.search(q, 10)).toEqual({
        tracks: [],
        notice: NOTICES.search,
      });
    }
    expect(NOTICES.search).toBe(
      "YouTube search isn't working right now. Paste a link instead."
    );
    expect(log).toHaveBeenCalledTimes(1);
  });
});

const viewer = {
  guestId: null,
  screen: "tv" as const,
  isHost: false,
  clientId: "tv",
};

const fakeVideos: VideoFetcher = {
  available: true,
  bytes: 0,
  fetch: async () => "",
  path: () => null,
  clear() {},
};

describe("the host switch", () => {
  it("is off by default, unavailable without yt-dlp, and survives a restart", () => {
    const { room, db } = makeRoom();
    const rules = () =>
      RoomSnapshotSchema.parse(buildSnapshot(room, viewer, 1, false)).rules;
    expect(rules().keylessSearch).toBe("unavailable");
    (room.deps as { videos?: VideoFetcher }).videos = fakeVideos;
    expect(rules().keylessSearch).toBe("off");
    expect(setKeylessSearch(room, true).ok).toBe(true);
    expect(rules().keylessSearch).toBe("on");
    expect(loadRoom(db).meta.keylessSearch).toBe(true);
  });

  it("turns guests' searches over to yt-dlp in a running party", async () => {
    const party = createParty({
      config: readConfig({ KARAOKE_DB: ":memory:", YTDLP_PATH: FAKE }),
      httpServer: createServer(),
      videos: fakeVideos,
    });
    const joined = joinGuest(party.room, { name: "Alice" });
    const token = joined.ok ? joined.data.guestToken! : "";
    const ask = (query: string) =>
      party.catalog.remote!({ query, limit: 10, token, address: "a" });
    expect((await ask("abba")).body).toMatchObject({ notice: NOTICES.noKey });
    setKeylessSearch(party.room, true);
    const first = ask("queen");
    // One search at a time for each guest.
    expect((await ask("other")).status).toBe(429);
    expect((await first).body).toMatchObject({
      tracks: [
        expect.objectContaining({ id: `youtube:${ID}` }),
        expect.anything(),
      ],
    });
    await party.close();
  });
});

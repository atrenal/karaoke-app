// @vitest-environment node
import { describe, expect, it, vi } from "vitest";
import { TrackSchema } from "@karaoke/shared";
import {
  UNKNOWN_DURATION_SEC,
  parseDuration,
  splitTitle,
  videoIdFromLink,
} from "../../packages/server/src/catalog/youtube-api.ts";
import {
  NOTICES,
  YOUTUBE_CACHE,
  YouTubeSource,
} from "../../packages/server/src/catalog/youtube.ts";
import { openDb } from "../../packages/server/src/store/db.ts";

const ID = "dQw4w9WgXcQ";
const ID2 = "a1B2c3D4e5F";

type Reply = { status?: number; body: unknown };

/** A fetch that answers by URL and records every call. */
function fakeFetch(route: (url: URL) => Reply | Error) {
  const calls: URL[] = [];
  const fn = vi.fn(async (input: string | URL | Request) => {
    const url = new URL(String(input));
    calls.push(url);
    const reply = route(url);
    if (reply instanceof Error) throw reply;
    return new Response(JSON.stringify(reply.body), {
      status: reply.status ?? 200,
    });
  });
  return { fetch: fn as unknown as typeof fetch, calls };
}

function video(id: string, extra: Record<string, unknown> = {}) {
  return {
    id,
    snippet: {
      title: "Queen - Bohemian Rhapsody (Karaoke Version)",
      channelTitle: "Sing King",
      liveBroadcastContent: "none",
    },
    contentDetails: { duration: "PT5M55S" },
    status: { embeddable: true },
    ...extra,
  };
}

function youtubeApi(url: URL): Reply {
  if (url.pathname.endsWith("/search")) {
    return { body: { items: [ID, ID2].map(videoId => ({ id: { videoId } })) } };
  }
  if (url.pathname.endsWith("/videos")) {
    const ids = url.searchParams.get("id")!.split(",");
    return {
      body: {
        items: ids.map(id =>
          id === ID2 ? video(id, { status: { embeddable: false } }) : video(id)
        ),
      },
    };
  }
  return {
    body: { title: "Adele - Hello (Karaoke)", author_name: "KaraFun" },
  };
}

function source(apiKey: string | null, route = youtubeApi) {
  const now = { t: 1_000_000 };
  const log = vi.fn();
  const fake = fakeFetch(route);
  const yt = new YouTubeSource({
    db: openDb(":memory:"),
    apiKey,
    now: () => now.t,
    fetch: fake.fetch,
    log,
  });
  return { yt, now, log, ...fake };
}

const quotaError = {
  status: 403,
  body: { error: { errors: [{ reason: "quotaExceeded" }] } },
};

describe("YouTube helpers", () => {
  it("finds the video id in the links people paste", () => {
    for (const link of [
      `https://www.youtube.com/watch?v=${ID}&t=42`,
      `youtube.com/watch?v=${ID}`,
      `https://youtu.be/${ID}?si=xyz`,
      `https://m.youtube.com/shorts/${ID}`,
      `https://music.youtube.com/watch?v=${ID}`,
      `https://www.youtube-nocookie.com/embed/${ID}`,
      // Shared from the YouTube app, with its text around the link.
      `Check out this video! https://youtu.be/${ID}?si=AbC123 via YouTube`,
      `Song title\nhttps://www.youtube.com/watch?v=${ID}&feature=shared`,
    ]) {
      expect(videoIdFromLink(link)).toBe(ID);
    }
    for (const text of [
      "bohemian rhapsody",
      `https://evil.example/watch?v=${ID}`,
      "https://youtube.com/watch?v=short",
      "https://youtube.com/channel/abc",
      "http://[",
    ]) {
      expect(videoIdFromLink(text)).toBeNull();
    }
  });

  it("reads ISO 8601 durations", () => {
    expect(parseDuration("PT3M42S")).toBe(222);
    expect(parseDuration("PT1H")).toBe(3600);
    expect(parseDuration("P1DT1S")).toBe(86_401);
    expect(parseDuration("P0D")).toBe(0);
    expect(parseDuration("junk")).toBe(0);
  });

  it("splits 'Artist - Song (Karaoke)' and falls back to the channel", () => {
    expect(
      splitTitle("Queen - Bohemian Rhapsody (Karaoke Version)", "SK")
    ).toEqual({ artist: "Queen", title: "Bohemian Rhapsody" });
    expect(splitTitle("Hello [Instrumental] | Sing King", "Sing King")).toEqual(
      {
        artist: "Sing King",
        title: "Hello",
      }
    );
  });
});

describe("YouTube source without an API key", () => {
  it("adds a pasted link through oEmbed, once, with a placeholder length", async () => {
    const { yt, calls } = source(null);
    const answer = await yt.search(`https://youtu.be/${ID}`, 15);
    expect(answer.notice).toBeUndefined();
    const [track] = answer.tracks;
    expect(TrackSchema.parse(track)).toMatchObject({
      id: `youtube:${ID}`,
      title: "Hello",
      artist: "Adele",
      durationSec: UNKNOWN_DURATION_SEC,
      kind: "video",
      hasLyrics: false,
    });
    expect(yt.resolve(`youtube:${ID}`)).toEqual(track);
    await yt.search(`https://www.youtube.com/watch?v=${ID}`, 15);
    expect(calls).toHaveLength(1);
    expect(calls[0].hostname).toBe("www.youtube.com");
  });

  it("explains a video that blocks embedding or doesn't exist", async () => {
    const blocked = source(null, () => ({ status: 401, body: {} }));
    expect(await blocked.yt.search(`youtu.be/${ID}`, 15)).toEqual({
      tracks: [],
      notice: "That video can't play outside YouTube",
    });
    const missing = source(null, () => ({ status: 404, body: {} }));
    expect((await missing.yt.search(`youtu.be/${ID}`, 15)).notice).toMatch(
      /wasn't found/
    );
  });

  it("says search needs a key, without calling YouTube", async () => {
    const { yt, calls } = source(null);
    expect(await yt.search("hello", 15)).toEqual({
      tracks: [],
      notice: NOTICES.noKey,
    });
    expect(await yt.search("  ", 15)).toEqual({ tracks: [] });
    expect(calls).toHaveLength(0);
  });

  it("reports an unreachable YouTube", async () => {
    const { yt } = source(null, () => new Error("offline"));
    expect((await yt.search(`youtu.be/${ID}`, 15)).notice).toBe(
      NOTICES.unavailable
    );
  });
});

describe("YouTube source with an API key", () => {
  it("searches karaoke versions, keeps only embeddable videos, and caches", async () => {
    const { yt, calls, now } = source("key");
    const answer = await yt.search("Bohemian  Rhapsody", 15);
    expect(answer.tracks.map(t => t.id)).toEqual([`youtube:${ID}`]);
    expect(answer.tracks[0].durationSec).toBe(355);
    expect(calls[0].searchParams.get("q")).toBe("bohemian rhapsody karaoke");
    expect(calls[0].searchParams.get("videoEmbeddable")).toBe("true");
    await yt.search("bohemian rhapsody", 15);
    expect(calls).toHaveLength(2);
    now.t += YOUTUBE_CACHE.searchTtlMs;
    await yt.search("bohemian rhapsody", 15);
    expect(calls).toHaveLength(4);
  });

  it("caches the full answer whatever the limit, and never an empty one", async () => {
    const { yt, calls } = source("key");
    expect((await yt.search("queen", 1)).tracks).toHaveLength(1);
    expect(calls[0].searchParams.get("maxResults")).toBe("15");
    expect((await yt.search("queen", 15)).tracks).toHaveLength(1);
    expect(calls).toHaveLength(2);

    const empty = source("key", url =>
      url.pathname.endsWith("/search")
        ? { body: { items: [] } }
        : youtubeApi(url)
    );
    await empty.yt.search("nothing", 15);
    await empty.yt.search("nothing", 15);
    expect(
      empty.calls.filter(u => u.pathname.endsWith("/search"))
    ).toHaveLength(2);
  });

  it("gives each caller of a shared search its own size", async () => {
    const { yt } = source("key");
    const [one, all] = await Promise.all([
      yt.search("abba", 1),
      yt.search("abba", 15),
    ]);
    const [late] = await Promise.all([
      yt.search("queen", 15),
      yt.search("queen", 0),
    ]);
    expect(one.tracks).toHaveLength(1);
    expect(all.tracks).toHaveLength(1);
    expect(late.tracks).toHaveLength(1);
    const pair = source("key", url =>
      url.pathname.endsWith("/videos")
        ? { body: { items: [video(ID), video(ID2)] } }
        : youtubeApi(url)
    );
    const [first, both] = await Promise.all([
      pair.yt.search("x", 1),
      pair.yt.search("x", 15),
    ]);
    expect(first.tracks).toHaveLength(1);
    expect(both.tracks).toHaveLength(2);
  });

  it("takes a short clip by link, though search drops it", async () => {
    const { yt } = source("key", url =>
      url.pathname.endsWith("/videos")
        ? {
            body: {
              items: [video(ID, { contentDetails: { duration: "PT45S" } })],
            },
          }
        : youtubeApi(url)
    );
    expect((await yt.search(`youtu.be/${ID}`, 15)).tracks[0].durationSec).toBe(
      45
    );
  });

  it("keeps YouTube's order and drops Shorts", async () => {
    const { yt } = source("key", url =>
      url.pathname.endsWith("/videos")
        ? {
            body: {
              items: [
                video(ID2),
                video(ID),
                video("Short1234ab", { contentDetails: { duration: "PT45S" } }),
              ],
            },
          }
        : {
            body: {
              items: [ID, ID2, "Short1234ab"].map(videoId => ({
                id: { videoId },
              })),
            },
          }
    );
    expect((await yt.search("x", 15)).tracks.map(t => t.sourceId)).toEqual([
      ID,
      ID2,
    ]);
  });

  it("treats YouTube's 'slow down' as a hiccup, not a bad key", async () => {
    const { yt, log } = source("key", () => ({
      status: 403,
      body: { error: { errors: [{ reason: "rateLimitExceeded" }] } },
    }));
    expect((await yt.search("a", 15)).notice).toBe(NOTICES.unavailable);
    expect(log).not.toHaveBeenCalled();
  });

  it("replaces a link's estimated length once the API can give the real one", async () => {
    const db = openDb(":memory:");
    const fake = fakeFetch(youtubeApi);
    const make = (apiKey: string | null) =>
      new YouTubeSource({ db, apiKey, now: () => 1, fetch: fake.fetch });
    await make(null).search(`youtu.be/${ID}`, 15);
    const real = await make("key").search(`youtu.be/${ID}`, 15);
    expect(real.tracks[0].durationSec).toBe(355);
  });

  it("shares one call between identical searches in flight", async () => {
    const { yt, calls } = source("key");
    await Promise.all([yt.search("abba", 15), yt.search("ABBA ", 15)]);
    expect(calls).toHaveLength(2);
  });

  it("drops live and over-long videos", async () => {
    const { yt } = source("key", url =>
      url.pathname.endsWith("/videos")
        ? {
            body: {
              items: [
                video(ID, { contentDetails: { duration: "P0D" } }),
                video(ID2, { contentDetails: { duration: "PT5H" } }),
              ],
            },
          }
        : youtubeApi(url)
    );
    expect((await yt.search("x", 15)).tracks).toEqual([]);
    expect((await yt.search(`youtu.be/${ID}`, 15)).notice).toMatch(
      /can't play/
    );
  });

  it("rests for an hour when the quota runs out, links still work", async () => {
    let spent = true;
    const { yt, calls, now, log } = source("key", url =>
      spent && url.hostname === "www.googleapis.com"
        ? quotaError
        : youtubeApi(url)
    );
    expect(await yt.search("abba", 15)).toEqual({
      tracks: [],
      notice: NOTICES.quota,
    });
    expect(log).toHaveBeenCalledOnce();
    expect(await yt.search("queen", 15)).toMatchObject({
      notice: NOTICES.quota,
    });
    expect(calls).toHaveLength(1);
    // A link skips the paused API and uses oEmbed.
    const link = await yt.search(`youtu.be/${ID}`, 15);
    expect(link.tracks[0].durationSec).toBe(UNKNOWN_DURATION_SEC);
    spent = false;
    now.t += YOUTUBE_CACHE.quotaPauseMs;
    expect((await yt.search("queen", 15)).tracks).toHaveLength(1);
  });

  it("falls back to oEmbed when the quota runs out during a link lookup", async () => {
    const { yt } = source("key", url =>
      url.hostname === "www.googleapis.com" ? quotaError : youtubeApi(url)
    );
    expect((await yt.search(`youtu.be/${ID}`, 15)).tracks[0].title).toBe(
      "Hello"
    );
  });

  it("warns once about a bad key", async () => {
    const { yt, log } = source("bad", () => ({
      status: 400,
      body: { error: { errors: [{ reason: "keyInvalid" }] } },
    }));
    expect((await yt.search("a", 15)).notice).toBe(NOTICES.key);
    await yt.search("b", 15);
    expect(log).toHaveBeenCalledOnce();
    expect(log.mock.calls[0][0]).toMatch(/YOUTUBE_API_KEY/);
  });

  it("reports other API failures as unavailable", async () => {
    const { yt } = source("key", () => ({ status: 500, body: "oops" }));
    expect((await yt.search("a", 15)).notice).toBe(NOTICES.unavailable);
  });

  it("forgets tracks after a week", async () => {
    const { yt, now } = source("key");
    await yt.search(`youtu.be/${ID}`, 15);
    now.t += YOUTUBE_CACHE.trackTtlMs;
    expect(yt.resolve(`youtube:${ID}`)).toBeUndefined();
  });
});

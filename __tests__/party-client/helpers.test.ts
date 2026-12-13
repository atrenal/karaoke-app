import { beforeEach, describe, expect, it, vi } from "vitest";
import { formatDuration, formatEta, secondsUntil } from "@/party/format";
import {
  HISTORY_LIMIT,
  loadHistory,
  recordQueued,
  saveHistory,
  toggleFavorite,
} from "@/party/history";
import { groupByArtist, searchCatalog } from "@/party/catalog";
import {
  createPartyStore,
  memoryStorage,
  roomCodeFromUrl,
} from "@/party/storage";
import { browserEnv } from "@/party/browser";
import { NOW, track } from "./fixtures";

describe("format", () => {
  it("formats durations", () => {
    expect(formatDuration(75)).toBe("1:15");
    expect(formatDuration(-3)).toBe("0:00");
    expect(formatDuration(59.9)).toBe("0:59");
  });

  it("formats an ETA", () => {
    expect(formatEta(null, NOW)).toBe("waiting for the host");
    expect(formatEta(NOW + 10_000, NOW)).toBe("any moment now");
    expect(formatEta(NOW + 4 * 60_000, NOW)).toBe("in about 4 min");
  });

  it("counts seconds until a time, never negative", () => {
    expect(secondsUntil(null, NOW)).toBe(0);
    expect(secondsUntil(NOW - 5000, NOW)).toBe(0);
    expect(secondsUntil(NOW + 1500, NOW)).toBe(2);
  });
});

describe("storage", () => {
  it("keeps tokens in local storage and the reload marker in session storage", () => {
    const local = memoryStorage();
    const session = memoryStorage();
    const store = createPartyStore(local, session);
    store.guestToken.set("g");
    store.reloadedFor.set("2");
    expect(local.getItem("karaoke.guestToken")).toBe("g");
    expect(session.getItem("karaoke.reloadedForContract")).toBe("2");
    expect(local.getItem("karaoke.reloadedForContract")).toBeNull();
    store.guestToken.clear();
    expect(store.guestToken.get()).toBeNull();
  });

  it("reads a room code from a link", () => {
    expect(roomCodeFromUrl("?room=kraz")).toBe("KRAZ");
    expect(roomCodeFromUrl("?room=IOIO")).toBeNull();
    expect(roomCodeFromUrl("")).toBeNull();
  });
});

describe("history", () => {
  it("moves a requeued track to the front and keeps its favourite", () => {
    let entries = recordQueued([], track(1), 1);
    entries = recordQueued(entries, track(2), 2);
    entries = toggleFavorite(entries, track(1).id);
    entries = recordQueued(entries, track(1), 3);
    expect(entries.map(e => [e.track.id, e.favorite, e.lastQueuedAt])).toEqual([
      ["mock:t1", true, 3],
      ["mock:t2", false, 2],
    ]);
  });

  it("keeps at most the limit", () => {
    let entries = recordQueued([], track(0), 0);
    for (let i = 1; i <= HISTORY_LIMIT + 5; i++) {
      entries = recordQueued(entries, track(i), i);
    }
    expect(entries).toHaveLength(HISTORY_LIMIT);
    expect(entries[0].track.id).toBe(`mock:t${HISTORY_LIMIT + 5}`);
  });

  it("saves per guest and drops entries that don't match the contract", () => {
    const storage = memoryStorage();
    const entries = recordQueued([], track(1), 1);
    saveHistory(storage, "g_a", entries);
    expect(loadHistory(storage, "g_a")).toEqual(entries);
    expect(loadHistory(storage, "g_b")).toEqual([]);

    storage.setItem(
      "karaoke.history.g_c",
      JSON.stringify([...entries, { track: { id: "jellyfin-1" } }])
    );
    expect(loadHistory(storage, "g_c")).toEqual(entries);
    storage.setItem("karaoke.history.g_d", "{not json");
    expect(loadHistory(storage, "g_d")).toEqual([]);
    storage.setItem("karaoke.history.g_e", '{"a":1}');
    expect(loadHistory(storage, "g_e")).toEqual([]);
  });
});

describe("catalog", () => {
  it("searches the party server and validates the answer", async () => {
    const fetchImpl = vi.fn(async () =>
      Response.json({ query: "one", tracks: [track(1)] })
    );
    expect(await searchCatalog("  one ", 10, fetchImpl)).toEqual([track(1)]);
    expect(fetchImpl).toHaveBeenCalledWith(
      "/api/catalog/search?q=one&limit=10",
      { cache: "no-store" }
    );
  });

  it("throws on an error status or a malformed answer", async () => {
    await expect(
      searchCatalog("x", 10, async () => new Response("", { status: 502 }))
    ).rejects.toThrow("Search failed (502)");
    await expect(
      searchCatalog("x", 10, async () => Response.json({ tracks: [{}] }))
    ).rejects.toThrow();
  });

  it("groups tracks by artist in name order", () => {
    const groups = groupByArtist([
      track(2),
      track(1),
      track(3),
      track(4, { artist: "" }),
    ]);
    expect(groups.map(g => [g.name, g.tracks.map(t => t.id)])).toEqual([
      ["Alpha Band", ["mock:t1", "mock:t3"]],
      ["Beta Crew", ["mock:t2"]],
      ["Unknown artist", ["mock:t4"]],
    ]);
  });
});

describe("browserEnv", () => {
  beforeEach(() => vi.unstubAllGlobals());

  it("reads the server contract from /api/config", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => Response.json({ contractVersion: 4 }))
    );
    expect(await browserEnv.serverContract()).toBe(4);
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => Response.json({}))
    );
    expect(await browserEnv.serverContract()).toBeNull();
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => {
        throw new Error("offline");
      })
    );
    expect(await browserEnv.serverContract()).toBeNull();
  });

  it("runs and cancels a repeating timer", () => {
    vi.useFakeTimers();
    const fn = vi.fn();
    const cancel = browserEnv.every(1000, fn);
    vi.advanceTimersByTime(2500);
    cancel();
    vi.advanceTimersByTime(5000);
    expect(fn).toHaveBeenCalledTimes(2);
    expect(Math.abs(browserEnv.now() - Date.now())).toBeLessThan(5);
    vi.useRealTimers();
  });
});

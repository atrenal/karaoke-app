import { describe, expect, it } from "vitest";
import {
  APPLAUSE_IDLE,
  AvatarInputSchema,
  CHEER_RULES,
  CatalogSearchResultSchema,
  CheerBatchSchema,
  CheerTickSchema,
  GuestNameSchema,
  HistoryPageSchema,
  LeaderboardEntrySchema,
  TrackSchema,
  applauseStep,
  averageMeter,
  batchTotal,
  clampSeek,
  completionFor,
  eligibleVoterIds,
  estimateClockOffset,
  fairInsertionIndex,
  fullBucket,
  isSafeImageUrl,
  meterStep,
  singerLoad,
  skipReached,
  takeCheerToken,
  trackId,
} from "@karaoke/shared";

const slot = (guestId: string, status = "pending") => ({ guestId, status });
const track = {
  id: trackId("mock", "neon-nights"),
  source: "mock" as const,
  sourceId: "neon-nights",
  title: "Neon Nights",
  artist: "The Placeholders",
  durationSec: 180,
  kind: "audio" as const,
  hasLyrics: true,
};

describe("cheer batches", () => {
  it("caps the total across emoji, not per emoji", () => {
    expect(
      CheerBatchSchema.safeParse({ counts: { "🔥": 30, "❤️": 20 } }).success
    ).toBe(true);
    expect(
      CheerBatchSchema.safeParse({ counts: { "🔥": 30, "❤️": 21 } }).success
    ).toBe(false);
    expect(
      CheerBatchSchema.safeParse({
        counts: { "🔥": 50, "❤️": 50, "🎤": 50, "👏": 50, "😂": 50, "🙌": 50 },
      }).success
    ).toBe(false);
    expect(CheerBatchSchema.safeParse({ counts: {} }).success).toBe(false);
    expect(batchTotal({ a: 2, b: undefined, c: 3 })).toBe(5);
  });

  it("rate-limits batches per guest with a token bucket", () => {
    let bucket = fullBucket(0);
    const allowed: boolean[] = [];
    for (let i = 0; i < CHEER_RULES.batchBucketSize + 2; i++) {
      const r = takeCheerToken(bucket, 0);
      allowed.push(r.allowed);
      bucket = r.bucket;
    }
    expect(allowed.filter(Boolean)).toHaveLength(CHEER_RULES.batchBucketSize);
    expect(takeCheerToken(bucket, CHEER_RULES.batchRefillMs - 1).allowed).toBe(
      false
    );
    expect(takeCheerToken(bucket, CHEER_RULES.batchRefillMs).allowed).toBe(
      true
    );
    // A clock going backwards never adds tokens.
    expect(takeCheerToken(bucket, -1000).allowed).toBe(false);
  });

  it("ticks are attributed to a song and ordered", () => {
    const tick = {
      seq: 3,
      queueItemId: "q_abcdefgh",
      bursts: [],
      meter: 0.5,
      applause: false,
      blasts: 0,
    };
    expect(CheerTickSchema.parse(tick)).toEqual(tick);
    expect(
      CheerTickSchema.safeParse({ ...tick, queueItemId: null }).success
    ).toBe(true);
    expect(CheerTickSchema.safeParse({ ...tick, seq: -1 }).success).toBe(false);
  });
});

describe("meter and applause", () => {
  it("ignores negative time and taps", () => {
    expect(meterStep(0.5, -1000, 0)).toBe(0.5);
    expect(meterStep(0.5, 0, -10)).toBe(0.5);
  });

  it("returns fresh objects and never lets the idle constant change", () => {
    const idle = applauseStep({ on: true, armed: true, highSince: 1 }, 0, 2);
    expect(idle).toEqual(APPLAUSE_IDLE);
    expect(idle).not.toBe(APPLAUSE_IDLE);
    expect(Object.isFrozen(APPLAUSE_IDLE)).toBe(true);
    const disarmed = { on: false, armed: false, highSince: null };
    expect(applauseStep(disarmed, 0.9, 5)).not.toBe(disarmed);
  });

  it("averages the meter over playing time", () => {
    expect(averageMeter([])).toBe(0);
    expect(
      averageMeter([
        { level: 1, durationMs: 1000 },
        { level: 0, durationMs: 3000 },
      ])
    ).toBe(0.25);
    expect(
      averageMeter([
        { level: 2, durationMs: 1000 },
        { level: 0.5, durationMs: -5 },
      ])
    ).toBe(1);
  });
});

describe("fair rotation", () => {
  it("appends to an empty queue", () => {
    expect(fairInsertionIndex([], "a", 0)).toBe(0);
  });

  it("puts a new singer at the end of the current round", () => {
    expect(fairInsertionIndex([slot("a"), slot("b"), slot("a")], "c", 0)).toBe(
      2
    );
  });

  it("counts the singer on stage as having had this round's turn", () => {
    const q = [slot("a", "on-stage"), slot("b"), slot("a")];
    expect(fairInsertionIndex(q, "c", 0)).toBe(1);
  });

  it("lets every other singer go once before a repeat singer", () => {
    expect(fairInsertionIndex([slot("a"), slot("b"), slot("c")], "a", 0)).toBe(
      3
    );
    expect(
      fairInsertionIndex([slot("a"), slot("b"), slot("c"), slot("b")], "a", 0)
    ).toBe(3);
  });

  it("never jumps the songs already shown as coming soon", () => {
    const q = ["a", "a", "a", "b", "b", "b"].map(g => slot(g));
    expect(fairInsertionIndex(q, "c", 0)).toBe(1);
    expect(fairInsertionIndex(q, "c")).toBe(5);
    expect(fairInsertionIndex(q.slice(0, 2), "c")).toBe(2);
  });

  it("ignores items that are neither pending nor on stage", () => {
    const q = [slot("a", "completed"), slot("b"), slot("c")];
    expect(fairInsertionIndex(q, "d", 0)).toBe(2);
  });
});

describe("singerLoad", () => {
  it("counts only pending and on-stage songs", () => {
    const q = [
      slot("a", "on-stage"),
      slot("a"),
      slot("a", "completed"),
      slot("a", "skipped"),
      slot("b"),
    ];
    expect(singerLoad(q, "a")).toBe(2);
  });
});

describe("clock edges", () => {
  it("clamps seeks to the song, 1 s before its end", () => {
    expect(clampSeek(-5, 200)).toBe(0);
    expect(clampSeek(9999, 200)).toBe(199);
    expect(clampSeek(10, 0.5)).toBe(0);
  });

  it("treats the last few seconds as a finished song", () => {
    expect(completionFor(196, 200)).toBe(1);
    expect(completionFor(100, 200)).toBe(0.5);
    expect(completionFor(-1, 200)).toBe(0);
    expect(completionFor(5, 0)).toBe(1);
  });

  it("drops negative round trips when estimating the offset", () => {
    expect(
      estimateClockOffset([
        { clientSentAt: 100, serverNow: 0, clientReceivedAt: 50 },
      ])
    ).toBe(0);
    expect(
      estimateClockOffset([
        { clientSentAt: 100, serverNow: 9_999, clientReceivedAt: 50 },
        { clientSentAt: 0, serverNow: 1010, clientReceivedAt: 20 },
      ])
    ).toBe(1000);
  });
});

describe("skip votes", () => {
  const guests = [
    { id: "singer", lastSeenAt: 0 },
    { id: "a", lastSeenAt: 0 },
    { id: "b", lastSeenAt: -10 * 60_000 },
    { id: "c", lastSeenAt: -60_000 },
  ];

  it("counts guests seen in the last 5 minutes, singer excluded", () => {
    expect(eligibleVoterIds(guests, "singer", 0)).toEqual(["a", "c"]);
  });

  it("re-evaluates the quorum against the current eligible set", () => {
    expect(skipReached(["a"], ["a", "c", "d"])).toBe(false);
    expect(skipReached(["a"], ["a", "c"])).toBe(true);
    expect(skipReached(["gone"], ["a"])).toBe(false);
    expect(skipReached([], [])).toBe(false);
  });
});

describe("tracks", () => {
  it("requires id to be source:sourceId", () => {
    expect(TrackSchema.safeParse(track).success).toBe(true);
    expect(TrackSchema.safeParse({ ...track, id: "mock:other" }).success).toBe(
      false
    );
    expect(TrackSchema.safeParse({ ...track, source: "youtube" }).success).toBe(
      false
    );
    expect(
      TrackSchema.safeParse({
        ...track,
        sourceId: "neon nights",
        id: "mock:neon nights",
      }).success
    ).toBe(false);
  });

  it("only accepts http(s) or same-origin thumbnails", () => {
    for (const url of [
      "https://i.ytimg.com/a.jpg",
      "http://192.168.1.2/x.png",
      "/thumbs/1.jpg",
    ]) {
      expect(isSafeImageUrl(url)).toBe(true);
    }
    for (const url of [
      "javascript:alert(1)",
      "data:image/png;base64,AA",
      "//evil.example/x",
      "not a url",
    ]) {
      expect(isSafeImageUrl(url)).toBe(false);
    }
    expect(
      TrackSchema.safeParse({ ...track, thumbnailUrl: "javascript:alert(1)" })
        .success
    ).toBe(false);
  });

  it("defines the catalog search shape", () => {
    expect(
      CatalogSearchResultSchema.parse({ query: "neon", tracks: [track] }).tracks
    ).toHaveLength(1);
  });
});

describe("guest input", () => {
  it("falls back to the microphone for unknown avatars instead of rejecting", () => {
    expect(AvatarInputSchema.parse("🦄")).toBe("🦄");
    expect(AvatarInputSchema.parse("💩")).toBe("🎤");
  });

  it("counts names in code points", () => {
    expect(GuestNameSchema.safeParse("🎤".repeat(20)).success).toBe(true);
    expect(GuestNameSchema.safeParse("🎤".repeat(21)).success).toBe(false);
    expect(GuestNameSchema.safeParse("é".repeat(20)).success).toBe(true);
  });
});

describe("scores REST shapes", () => {
  it("bounds leaderboard scores and pages history", () => {
    const entry = {
      guestId: "g_abcdefgh",
      name: "A",
      avatarEmoji: "🎤",
      color: "#9333ea",
      bestScore: 101,
      bestGrade: "A+",
      bestSongTitle: "x",
      songsSung: 1,
    };
    expect(LeaderboardEntrySchema.safeParse(entry).success).toBe(false);
    expect(HistoryPageSchema.parse({ entries: [], nextBefore: null })).toEqual({
      entries: [],
      nextBefore: null,
    });
  });
});

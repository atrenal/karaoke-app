import { describe, expect, it } from "vitest";
import {
  AVATARS,
  AddSongSchema,
  CLIENT_EVENTS,
  CLIENT_EVENT_SCHEMAS,
  CheerBatchSchema,
  ERROR_CODES,
  ErrorCodeSchema,
  GuestNameSchema,
  JoinSchema,
  MoveSongSchema,
  PinSchema,
  PlaybackSchema,
  CONTRACT_VERSION,
  QueueViewSchema,
  RoomCodeSchema,
  RoomSnapshotSchema,
  TrackSchema,
  ackSchema,
  fail,
  gradeFor,
  newActionId,
  normalizeAvatar,
  ok,
  randomId,
  trackId,
} from "@karaoke/shared";
import { z } from "zod";

const track = {
  id: trackId("mock", "neon-nights"),
  source: "mock",
  sourceId: "neon-nights",
  title: "Neon Nights",
  artist: "The Placeholders",
  durationSec: 180,
  kind: "audio",
  hasLyrics: true,
};

const item = {
  id: "q_abcdefgh",
  track,
  guestId: "g_abcdefgh",
  singer: { name: "Alice", avatarEmoji: "🦄", color: "#9333ea" },
  addedAt: 1,
  status: "pending",
};

describe("ids", () => {
  it("room codes are 4 letters without I or O", () => {
    expect(RoomCodeSchema.safeParse("KRAZ").success).toBe(true);
    expect(RoomCodeSchema.safeParse("KRAI").success).toBe(false);
    expect(RoomCodeSchema.parse(" kraz ")).toBe("KRAZ");
  });

  it("action ids are URL-safe and random", () => {
    const a = newActionId();
    expect(a).toMatch(/^[A-Za-z0-9_-]{16}$/);
    expect(a).not.toBe(newActionId());
    expect(randomId(40)).toHaveLength(40);
  });

  it("PINs are 4 to 8 digits", () => {
    expect(PinSchema.safeParse("1234").success).toBe(true);
    expect(PinSchema.safeParse("123").success).toBe(false);
    expect(PinSchema.safeParse("123456789").success).toBe(false);
    expect(PinSchema.safeParse("12a4").success).toBe(false);
  });
});

describe("guest names and avatars", () => {
  it("trims and collapses whitespace", () => {
    expect(GuestNameSchema.parse("  Ali   ce ")).toBe("Ali ce");
  });

  it("rejects empty, long and control-character names", () => {
    expect(GuestNameSchema.safeParse("   ").success).toBe(false);
    expect(GuestNameSchema.safeParse("x".repeat(21)).success).toBe(false);
    expect(GuestNameSchema.safeParse("a\u0007b").success).toBe(false);
  });

  it("falls back to the microphone for unknown avatars", () => {
    expect(normalizeAvatar(AVATARS[2])).toBe(AVATARS[2]);
    expect(normalizeAvatar("💩")).toBe("🎤");
    expect(normalizeAvatar(undefined)).toBe("🎤");
  });
});

describe("tracks", () => {
  it("accepts a source-agnostic track", () => {
    expect(TrackSchema.parse(track)).toEqual(track);
  });

  it("rejects unknown sources in ids", () => {
    expect(TrackSchema.safeParse({ ...track, id: "jellyfin:1" }).success).toBe(
      false
    );
  });
});

describe("intents", () => {
  it("join needs a valid room code and screen", () => {
    expect(
      JoinSchema.safeParse({
        contractVersion: 1,
        roomCode: "KRAZ",
        screen: "phone",
        name: "Bo",
      }).success
    ).toBe(true);
    expect(
      JoinSchema.safeParse({
        contractVersion: 1,
        roomCode: "KRAZ",
        screen: "fridge",
      }).success
    ).toBe(false);
  });

  it("needs the room code, or a host token on the TV and admin screens", () => {
    const hostToken = "h".repeat(32);
    const join = (more: object) =>
      JoinSchema.safeParse({ contractVersion: 2, ...more }).success;
    expect(join({ screen: "phone", name: "Bo" })).toBe(false);
    expect(join({ screen: "phone", name: "Bo", hostToken })).toBe(false);
    expect(join({ screen: "tv" })).toBe(false);
    expect(join({ screen: "admin" })).toBe(false);
    expect(join({ screen: "tv", roomCode: "kraz" })).toBe(true);
    expect(join({ screen: "tv", hostToken })).toBe(true);
    expect(join({ screen: "admin", hostToken })).toBe(true);
  });

  it("add-song sends only a track id", () => {
    const parsed = AddSongSchema.parse({
      actionId: newActionId(),
      trackId: track.id,
      extra: 1,
    });
    expect(Object.keys(parsed).sort()).toEqual(["actionId", "trackId"]);
  });

  it("move-song moves by id, null meaning the end", () => {
    expect(
      MoveSongSchema.safeParse({
        actionId: newActionId(),
        queueItemId: "q_abcdefgh",
        beforeId: null,
      }).success
    ).toBe(true);
    expect(
      MoveSongSchema.safeParse({
        actionId: newActionId(),
        queueItemId: "q_abcdefgh",
        toIndex: 2,
      }).success
    ).toBe(false);
  });

  it("playback actions carry their own fields", () => {
    const actionId = newActionId();
    expect(
      PlaybackSchema.safeParse({ actionId, action: "seek", positionSec: 12 })
        .success
    ).toBe(true);
    expect(
      PlaybackSchema.safeParse({ actionId, action: "volume", volume: 2 })
        .success
    ).toBe(false);
    expect(
      PlaybackSchema.safeParse({ actionId, action: "rewind" }).success
    ).toBe(false);
  });

  it("cheer batches drop oversized counts and unknown emoji", () => {
    expect(CheerBatchSchema.safeParse({ counts: { "🔥": 3 } }).success).toBe(
      true
    );
    expect(CheerBatchSchema.safeParse({ counts: { "🔥": 51 } }).success).toBe(
      false
    );
    expect(CheerBatchSchema.safeParse({ counts: { "💩": 1 } }).success).toBe(
      false
    );
  });

  it("every client event has a schema", () => {
    for (const name of Object.values(CLIENT_EVENTS)) {
      expect(CLIENT_EVENT_SCHEMAS[name]).toBeDefined();
    }
  });
});

describe("acks and errors", () => {
  const schema = ackSchema(z.object({ n: z.number() }));

  it("builds both ack shapes", () => {
    expect(schema.parse(ok({ n: 1 }))).toEqual({ ok: true, data: { n: 1 } });
    expect(schema.parse(fail(ERROR_CODES.NOT_HOST, "Host only"))).toEqual({
      ok: false,
      code: "NOT_HOST",
      message: "Host only",
    });
  });

  it("knows every error code", () => {
    expect(ErrorCodeSchema.safeParse("SONG_LIMIT_REACHED").success).toBe(true);
    expect(ErrorCodeSchema.safeParse("NOPE").success).toBe(false);
  });
});

describe("grades", () => {
  it("maps scores to grades", () => {
    expect(gradeFor(100)).toBe("A+");
    expect(gradeFor(90)).toBe("A");
    expect(gradeFor(74)).toBe("B-");
    expect(gradeFor(50)).toBe("D");
    expect(gradeFor(49)).toBe("F");
  });
});

describe("snapshots", () => {
  const guestView = {
    scope: "guest",
    upcoming: [item],
    mine: [{ item: { ...item, id: "q_mine0001" }, position: 7, etaAt: 5 }],
    later: [{ name: "Bob", avatarEmoji: "🎸", color: "#2563eb", songs: 2 }],
    total: 9,
  };

  it("guest queue views hide everything past the window", () => {
    expect(QueueViewSchema.parse(guestView).scope).toBe("guest");
    expect(
      QueueViewSchema.safeParse({ scope: "guest", items: [item] }).success
    ).toBe(false);
  });

  it("parses a full room snapshot", () => {
    const snapshot = {
      version: 3,
      serverNow: 1000,
      contractVersion: CONTRACT_VERSION,
      roomCode: "KRAZ",
      phase: {
        phase: "song",
        startedAt: 0,
        endsAt: 180_000,
        currentItemId: "q_abcdefgh",
        clock: { anchorServerMs: 0, anchorPositionSec: 0, rate: 1 },
        volume: 1,
        muted: false,
      },
      currentItem: { ...item, status: "on-stage" },
      queue: { scope: "full", items: [] },
      requests: [],
      guests: [
        {
          id: "g_abcdefgh",
          name: "Alice",
          avatarEmoji: "🦄",
          color: "#9333ea",
          online: true,
        },
      ],
      skipVote: {
        queueItemId: "q_abcdefgh",
        votes: 1,
        needed: 2,
        youVoted: false,
      },
      lastScore: null,
      scoresVersion: 0,
      download: null,
      tvs: [{ id: "tv_abcdefgh", number: 1, role: "main", you: true }],
      hosts: [],
      announcement: null,
      you: { guestId: null, screen: "tv", isHost: false, tvRole: "main" },
      durations: { bumperMs: 15_000, scoreMs: 15_000 },
      rules: {
        perSingerLimit: 3,
        comingSoonCount: 5,
        pinSet: false,
        pinRequired: true,
        queueLocked: false,
        approvalRequired: false,
        videoFallback: "unavailable",
        videoCacheBytes: 0,
        videoCacheSongs: 5,
        keylessSearch: "unavailable",
        forceYtdlp: "unavailable",
        autoplay: true,
        autoDj: true,
        soundboard: false,
        gapMusic: true,
        songCatalog: "unavailable",
      },
    };
    expect(RoomSnapshotSchema.parse(snapshot).version).toBe(3);
    expect(
      RoomSnapshotSchema.safeParse({ ...snapshot, contractVersion: 1 }).success
    ).toBe(false);
  });
});

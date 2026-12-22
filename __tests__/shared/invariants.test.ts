import { describe, expect, it } from "vitest";
import {
  CONTRACT_VERSION,
  snapshotViolations,
  type RoomSnapshot,
} from "@karaoke/shared";

const track = {
  id: "mock:neon-nights",
  source: "mock" as const,
  sourceId: "neon-nights",
  title: "Neon Nights",
  artist: "The Placeholders",
  durationSec: 180,
  kind: "audio" as const,
  hasLyrics: true,
};
const item = (id: string, status: "pending" | "on-stage" = "pending") => ({
  id,
  track,
  guestId: "g_abcdefgh",
  singer: { name: "Alice", avatarEmoji: "🦄" as const, color: "#9333ea" },
  addedAt: 1,
  status,
});

function base(): RoomSnapshot {
  return {
    version: 1,
    serverNow: 1000,
    contractVersion: CONTRACT_VERSION,
    roomCode: "KRAZ",
    phase: {
      phase: "song",
      startedAt: 0,
      endsAt: 180_000,
      currentItemId: "q_current0",
      clock: { anchorServerMs: 0, anchorPositionSec: 0, rate: 1 },
      volume: 1,
      muted: false,
    },
    currentItem: item("q_current0", "on-stage"),
    queue: { scope: "full", items: [item("q_next0000")] },
    requests: [],
    guests: [],
    skipVote: null,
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
}

describe("snapshotViolations", () => {
  it("passes a consistent snapshot", () => {
    expect(snapshotViolations(base())).toEqual([]);
  });

  it("catches phase, clock and current-item mismatches", () => {
    const s = base();
    s.phase = { ...s.phase, clock: null, currentItemId: "q_other000" };
    expect(snapshotViolations(s)).toEqual(
      expect.arrayContaining([
        "song phase ⇔ clock",
        "currentItemId matches currentItem.id",
      ])
    );
    const lobby = base();
    lobby.phase = { ...lobby.phase, phase: "lobby", clock: null };
    expect(snapshotViolations(lobby)).toEqual(
      expect.arrayContaining([
        "bumper/song/score ⇔ currentItem",
        "lobby and stopped have no endsAt",
      ])
    );
    const paused = base();
    paused.phase = {
      ...paused.phase,
      clock: { anchorServerMs: 0, anchorPositionSec: 5, rate: 0 },
    };
    expect(snapshotViolations(paused)).toContain(
      "song endsAt is null exactly while paused"
    );
    const bumper = base();
    bumper.phase = {
      ...bumper.phase,
      phase: "bumper",
      clock: null,
      endsAt: null,
    };
    expect(snapshotViolations(bumper)).toContain(
      "bumper and score have endsAt"
    );
    const offStage = base();
    offStage.currentItem = item("q_current0");
    expect(snapshotViolations(offStage)).toContain(
      "the song on stage has status on-stage"
    );
    const vote = base();
    vote.skipVote = {
      queueItemId: "q_other000",
      votes: 1,
      needed: 2,
      youVoted: false,
    };
    expect(snapshotViolations(vote)).toContain(
      "a skip vote is only for the song being sung"
    );
  });

  it("catches viewer mismatches", () => {
    const s = base();
    s.you = {
      guestId: "g_abcdefgh",
      screen: "admin",
      isHost: false,
      tvRole: "main",
    };
    expect(snapshotViolations(s)).toEqual(
      expect.arrayContaining([
        "tvRole only on TV screens",
        "guestId exactly on phone screens",
        "only TV and host see the full queue",
      ])
    );
  });

  it("catches full-queue and guest-view inconsistencies", () => {
    const full = base();
    full.queue = { scope: "full", items: [item("q_current0", "on-stage")] };
    expect(snapshotViolations(full)).toEqual(
      expect.arrayContaining([
        "queue items are all pending",
        "the current song is not in the queue",
      ])
    );
    const guest = base();
    guest.you = {
      guestId: "g_abcdefgh",
      screen: "phone",
      isHost: false,
      tvRole: null,
    };
    guest.tvs = [];
    const upcoming = ["1", "2", "3", "4", "5", "6"].map(n =>
      item(`q_up00000${n}`)
    );
    guest.queue = {
      scope: "guest",
      upcoming,
      mine: [{ item: upcoming[0], position: 2, etaAt: null }],
      later: [
        { name: "Zed", avatarEmoji: "🎤", color: "#9333ea", songs: 1 },
        { name: "Amy", avatarEmoji: "🎤", color: "#9333ea", songs: 1 },
      ],
      total: 7,
    };
    expect(snapshotViolations(guest)).toEqual(
      expect.arrayContaining([
        "upcoming fits the coming-soon window",
        "mine never repeats upcoming",
        "mine positions are past the window",
        "total counts every pending song once",
        "later is sorted by name",
      ])
    );
  });

  it("catches song requests that break the approval rules", () => {
    const off = base();
    off.you = { ...off.you, isHost: true };
    off.requests = [item("q_request0")];
    expect(snapshotViolations(off)).toEqual([
      "requests only while approval is on",
    ]);

    const tv = base();
    tv.rules.approvalRequired = true;
    tv.requests = [item("q_next0000")];
    expect(snapshotViolations(tv)).toEqual([
      "a guest sees only their own requests",
      "a request is not in the queue",
    ]);

    const phone = base();
    phone.rules.approvalRequired = true;
    phone.you = {
      guestId: "g_someone1",
      screen: "phone",
      isHost: false,
      tvRole: null,
    };
    phone.tvs = [];
    phone.queue = {
      scope: "guest",
      upcoming: [],
      mine: [],
      later: [],
      total: 0,
    };
    phone.requests = [item("q_request0")];
    expect(snapshotViolations(phone)).toEqual([
      "a guest sees only their own requests",
    ]);
  });

  it("catches TV lists that break the role and visibility rules", () => {
    const other = { id: "tv_ijklmnop", number: 2, role: "main", you: false };
    const tv = base();
    tv.tvs = [
      { id: "tv_abcdefgh", number: 2, role: "mirror", you: true },
      other as RoomSnapshot["tvs"][number],
    ];
    expect(snapshotViolations(tv)).toEqual([
      "TV numbers are unique",
      "a TV sees itself in tvs, with its own role",
      "only hosts see other TVs",
    ]);

    const host = base();
    host.you = { guestId: null, screen: "admin", isHost: true, tvRole: null };
    host.tvs = [
      { id: "tv_abcdefgh", number: 1, role: "main", you: false },
      { id: "tv_ijklmnop", number: 2, role: "main", you: false },
    ];
    expect(snapshotViolations(host)).toEqual(["at most one main TV"]);
    host.tvs[0].you = true;
    expect(snapshotViolations(host)).toContain(
      "a TV sees itself in tvs, with its own role"
    );
  });
});

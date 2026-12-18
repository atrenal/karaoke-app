import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { CHEER_RULES, type CheerTick } from "@karaoke/shared";
import { PhoneApp } from "@/components/phone/PhoneApp";
import { TvApp } from "@/components/tv/TvApp";
import {
  EMPTY_CROWD,
  applyTick,
  floatersFor,
  isNewBlast,
  floaterSpot,
  laneLeft,
  MIDDLE_SHARE,
} from "@/components/tv/CrowdLayer";
import { HYPE_BLAST_MS, makeSparks, shoutFor } from "@/components/tv/HypeBlast";
import { CheerTicks } from "@/party/cheer-ticks";
import { takeBatch } from "@/party/useCheering";
import { ALICE, BOB, onStage } from "./fixtures";
import {
  fakeConnection,
  resetParty,
  setParty,
  type FakeConnection,
} from "./mockParty";

vi.mock("@/party/PartyProvider", () => import("./mockParty"));

/**
 * jsdom has no AnimationEvent, so React listens for the prefixed name there; a
 * real browser sends animationend.
 */
const animationEnd = (el: Element) =>
  fireEvent(el, new Event("webkitAnimationEnd", { bubbles: true }));

let connection: FakeConnection;
beforeEach(() => {
  resetParty();
  connection = fakeConnection();
});
afterEach(() => {
  vi.useRealTimers();
});

const guestView = {
  scope: "guest",
  upcoming: [],
  mine: [],
  later: [],
  total: 0,
};
const vote = (over = {}) => ({
  queueItemId: "q_item000001",
  votes: 1,
  needed: 2,
  youVoted: false,
  ...over,
});
const tick = (over: Partial<CheerTick> = {}): CheerTick => ({
  seq: 1,
  queueItemId: "q_item000001",
  bursts: [{ emoji: "🔥", count: 5, guestId: BOB.id }],
  meter: 0.5,
  applause: false,
  blasts: 0,
  ...over,
});

describe("phone cheer pad", () => {
  it("batches taps every interval and votes to skip", async () => {
    vi.useFakeTimers();
    setParty(
      {
        status: "joined",
        snapshot: onStage(1, {}, {
          you: { guestId: BOB.id, screen: "phone", tvRole: null },
          queue: guestView,
          skipVote: vote(),
        } as never),
      },
      connection
    );
    render(<PhoneApp />);
    expect(screen.getByTestId("cheer-pad")).toHaveTextContent(
      `Cheer for ${ALICE.avatarEmoji} ${ALICE.name}`
    );
    const [fire, heart] = screen.getAllByTestId("cheer-button");
    fireEvent.click(fire);
    fireEvent.click(fire);
    fireEvent.click(heart);
    act(() => vi.advanceTimersByTime(CHEER_RULES.batchIntervalMs));
    expect(connection.cheer).toHaveBeenCalledWith({ "🔥": 2, "❤️": 1 });
    act(() => vi.advanceTimersByTime(CHEER_RULES.batchIntervalMs));
    expect(connection.cheer).toHaveBeenCalledTimes(1);

    // The skip vote sits on the Queue tab, away from the cheer buttons.
    expect(screen.queryByTestId("vote-skip-button")).toBeNull();
    fireEvent.click(screen.getByTestId("queue-tab"));
    expect(screen.getByTestId("skip-votes")).toHaveTextContent("1 of 2 votes");
    vi.useRealTimers();
    connection.replies["vote-skip"] = {
      ok: false,
      code: "ALREADY_VOTED",
      message: "You already voted to skip this one",
    };
    fireEvent.click(screen.getByTestId("vote-skip-button"));
    await waitFor(() =>
      expect(screen.getByTestId("vote-skip-error")).toHaveTextContent(
        "already voted"
      )
    );
    expect(connection.act).toHaveBeenCalledWith("vote-skip", {
      queueItemId: "q_item000001",
    });
  });

  it("lets the singer cheer but not vote, and hides outside songs", () => {
    setParty(
      {
        status: "joined",
        snapshot: onStage(1, {}, {
          you: { guestId: ALICE.id, screen: "phone", tvRole: null },
          queue: guestView,
          skipVote: vote(),
        } as never),
      },
      connection
    );
    const { rerender } = render(<PhoneApp />);
    expect(screen.getByTestId("cheer-pad")).toHaveTextContent("You're on!");
    fireEvent.click(screen.getByTestId("queue-tab"));
    expect(screen.getByTestId("now-playing")).toBeInTheDocument();
    expect(screen.queryByTestId("vote-skip-button")).toBeNull();
    setParty({
      snapshot: onStage(1, {}, {
        you: { guestId: BOB.id, screen: "phone", tvRole: null },
        queue: guestView,
        skipVote: vote({ youVoted: true }),
      } as never),
    });
    rerender(<PhoneApp />);
    expect(screen.getByTestId("vote-skip-button")).toBeDisabled();
    expect(screen.getByTestId("vote-skip-button")).toHaveTextContent(
      "You voted"
    );
  });

  it("pops a copy of the emoji on every tap, and clears it after", () => {
    setParty(
      {
        status: "joined",
        snapshot: onStage(1, {}, {
          you: { guestId: BOB.id, screen: "phone", tvRole: null },
          queue: guestView,
        } as never),
      },
      connection
    );
    render(<PhoneApp />);
    const [fire] = screen.getAllByTestId("cheer-button");
    for (let i = 0; i < 8; i++) fireEvent.click(fire);
    const pops = screen.getAllByTestId("cheer-pop");
    expect(pops).toHaveLength(6);
    expect(fire).toHaveClass("touch-manipulation", "select-none");
    for (const pop of pops) animationEnd(pop);
    expect(screen.queryByTestId("cheer-pop")).toBeNull();
  });

  it("never sends more than a batch's worth of taps at once", () => {
    expect(takeBatch({ "🔥": 40, "👏": 30 }, 50)).toEqual({
      batch: { "🔥": 40, "👏": 10 },
      rest: { "👏": 20 },
    });
    expect(takeBatch({})).toEqual({ batch: {}, rest: {} });
  });
});

describe("TV crowd layer", () => {
  it("floats bursts, shows the meter, applause and skip votes", () => {
    setParty(
      {
        status: "joined",
        snapshot: onStage(1, {}, { skipVote: vote() } as never),
      },
      connection
    );
    render(<TvApp />);
    expect(screen.getByTestId("cheer-meter")).toHaveAttribute(
      "aria-valuenow",
      "0"
    );
    expect(screen.getByTestId("tv-skip-votes")).toHaveTextContent(
      "Skip votes: 1 of 2"
    );
    act(() => connection.ticks.receive(tick({ applause: true })));
    expect(screen.getAllByTestId("cheer-floater")).toHaveLength(2);
    expect(screen.getByTestId("cheer-meter")).toHaveAttribute(
      "aria-valuenow",
      "0.5"
    );
    expect(screen.getByTestId("applause")).toBeInTheDocument();
  });

  it("keeps a pool of the newest floaters", () => {
    let key = 0;
    const many = tick({
      bursts: Array.from({ length: 70 }, () => ({
        emoji: "❤️" as const,
        count: 50,
        guestId: BOB.id,
      })),
    });
    const crowd = applyTick(
      EMPTY_CROWD,
      many,
      () => ++key,
      () => 0.5
    );
    expect(crowd.floaters).toHaveLength(CHEER_RULES.tvHeartPoolSize);
    expect(crowd.floaters[0].key).toBe(70 * 4 - 50 + 1);
    expect(crowd.floaters[0]).toMatchObject({ left: 16, bottom: 19, size: 4 });
  });

  it("sends up more floaters for more taps, mostly in the side lanes", () => {
    expect([1, 3, 4, 9, 50].map(floatersFor)).toEqual([1, 1, 2, 3, 4]);
    expect(laneLeft(0)).toBe(2);
    expect(laneLeft(0.6)).toBeCloseTo(18.8);
    expect(laneLeft(0.62)).toBeCloseTo(76.36);
    expect(laneLeft(0.99)).toBeCloseTo(86.72);
    let key = 0;
    const crowd = applyTick(
      EMPTY_CROWD,
      tick({ bursts: [{ emoji: "🔥", count: 7, guestId: BOB.id }] }),
      () => ++key,
      () => 0
    );
    expect(crowd.floaters.map(f => f.delayMs)).toEqual([0, 180, 360]);
  });

  it("puts about one floater in seven in the middle, smaller", () => {
    const rolls =
      (...r: number[]) =>
      () =>
        r.shift() ?? 0;
    expect(floaterSpot(rolls(0.1, 0.5, 0.5))).toEqual({
      left: 50,
      bottom: 4,
      scale: 0.75,
    });
    expect(floaterSpot(rolls(MIDDLE_SHARE, 0, 1))).toEqual({
      left: 2,
      bottom: 34,
      scale: 1,
    });
    const spots = Array.from({ length: 2000 }, () => floaterSpot());
    const middle = spots.filter(s => s.left > 25 && s.left < 75).length;
    expect(middle / spots.length).toBeGreaterThan(0.08);
    expect(middle / spots.length).toBeLessThan(0.25);
  });

  it("clears each floater from the TV once it has floated away", () => {
    setParty({ status: "joined", snapshot: onStage(1) }, connection);
    render(<TvApp />);
    act(() => connection.ticks.receive(tick({ seq: 1 })));
    const floaters = screen.getAllByTestId("cheer-floater");
    expect(floaters).toHaveLength(2);
    animationEnd(floaters[0]);
    expect(screen.getAllByTestId("cheer-floater")).toHaveLength(1);
    animationEnd(floaters[1]);
    expect(screen.queryByTestId("cheer-floater")).toBeNull();
  });

  it("blows up into the hype blast when the crowd fills the meter", () => {
    vi.useFakeTimers();
    setParty({ status: "joined", snapshot: onStage(1) }, connection);
    render(<TvApp />);
    act(() => connection.ticks.receive(tick({ seq: 1, blasts: 0 })));
    expect(screen.queryByTestId("hype-blast")).toBeNull();
    act(() => connection.ticks.receive(tick({ seq: 2, blasts: 1, meter: 0 })));
    const blast = screen.getByTestId("hype-blast");
    expect(blast).toHaveTextContent(shoutFor(1));
    expect(blast).toHaveTextContent("The crowd loves");
    // The text sits in the side columns; the middle keeps the lyrics.
    expect(screen.getByTestId("hype-blast-shout")).toHaveTextContent(
      shoutFor(1)
    );
    expect(screen.getByTestId("hype-blast-singer")).toHaveTextContent(
      "The crowd loves"
    );
    act(() => vi.advanceTimersByTime(HYPE_BLAST_MS));
    expect(screen.queryByTestId("hype-blast")).toBeNull();
  });

  it("only blasts for a new blast of the song, never on the first tick", () => {
    const item = "q_item000001";
    expect(isNewBlast(EMPTY_CROWD, tick({ blasts: 2 }))).toBe(false);
    const seen = { ...EMPTY_CROWD, itemId: item, blasts: 1 };
    expect(isNewBlast(seen, tick({ blasts: 1 }))).toBe(false);
    expect(isNewBlast(seen, tick({ blasts: 2 }))).toBe(true);
    expect(
      isNewBlast(seen, tick({ queueItemId: "q_item000002", blasts: 1 }))
    ).toBe(true);
    expect(isNewBlast(seen, tick({ queueItemId: null, blasts: 0 }))).toBe(
      false
    );
  });

  it("varies the shout and sends sparks out in every direction", () => {
    expect(shoutFor(1)).toBe("ON FIRE!");
    expect(shoutFor(0)).toBe("ON FIRE!");
    expect(shoutFor(6)).toBe("ON FIRE!");
    expect(shoutFor(2)).not.toBe(shoutFor(1));
    const sparks = makeSparks(() => 0);
    expect(sparks).toHaveLength(36);
    expect(sparks[0].style).toMatchObject({ "--dx": "30vw", "--dy": "0vh" });
  });

  it("drops out-of-order and malformed ticks until reset", () => {
    const ticks = new CheerTicks();
    const seen: number[] = [];
    ticks.subscribe(t => seen.push(t.seq));
    ticks.receive(tick({ seq: 2 }));
    ticks.receive(tick({ seq: 1 }));
    ticks.receive({ nope: true });
    ticks.receive(tick({ seq: 3 }));
    ticks.reset();
    ticks.receive(tick({ seq: 1 }));
    expect(seen).toEqual([2, 3, 1]);
  });
});

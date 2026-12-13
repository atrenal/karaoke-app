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
import { applyTick } from "@/components/tv/CrowdLayer";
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
    expect(screen.getAllByTestId("cheer-floater")).toHaveLength(1);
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
      { floaters: [], meter: 0, applause: false },
      many,
      () => ++key,
      () => 0.5
    );
    expect(crowd.floaters).toHaveLength(CHEER_RULES.tvHeartPoolSize);
    expect(crowd.floaters[0].key).toBe(21);
    expect(crowd.floaters[0]).toMatchObject({ left: 50, size: 4 });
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

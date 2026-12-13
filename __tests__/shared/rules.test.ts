import { describe, expect, it } from "vitest";
import {
  APPLAUSE_IDLE,
  CHEER_RULES,
  COLORS,
  applauseStep,
  cheerPoints,
  colorForIndex,
  estimateClockOffset,
  meterStep,
  needsReanchor,
  positionAt,
  singerLoad,
  songEndsAt,
  votesNeeded,
  waitBeforeSec,
  type ApplauseState,
} from "@karaoke/shared";

describe("clock", () => {
  const playing = {
    anchorServerMs: 10_000,
    anchorPositionSec: 30,
    rate: 1 as const,
  };
  const paused = { ...playing, rate: 0 as const };

  it("advances while playing and clamps to the song", () => {
    expect(positionAt(playing, 15_000, 200)).toBe(35);
    expect(positionAt(playing, 1_000_000, 200)).toBe(200);
    expect(positionAt(playing, 0, 200)).toBe(20);
    expect(positionAt({ ...playing, anchorPositionSec: 0 }, 0, 200)).toBe(0);
  });

  it("holds still while paused", () => {
    expect(positionAt(paused, 99_000, 200)).toBe(30);
    expect(songEndsAt(paused, 200)).toBeNull();
  });

  it("derives the end time instead of storing it", () => {
    expect(songEndsAt(playing, 200)).toBe(10_000 + 170_000);
    expect(songEndsAt({ ...playing, anchorPositionSec: 250 }, 200)).toBe(
      10_000
    );
  });

  it("re-anchors only past the drift threshold", () => {
    expect(needsReanchor(30, 31.4)).toBe(false);
    expect(needsReanchor(30, 31.6)).toBe(true);
    expect(needsReanchor(30, 28.4)).toBe(true);
  });
});

describe("estimateClockOffset", () => {
  it("is 0 with no samples", () => {
    expect(estimateClockOffset([])).toBe(0);
  });

  it("trusts the fastest round trips", () => {
    // True offset +500. Slow samples are skewed by asymmetric queuing.
    const samples = [
      { clientSentAt: 0, serverNow: 520, clientReceivedAt: 40 },
      { clientSentAt: 100, serverNow: 620, clientReceivedAt: 140 },
      { clientSentAt: 200, serverNow: 1400, clientReceivedAt: 1200 },
      { clientSentAt: 300, serverNow: 1900, clientReceivedAt: 1500 },
      { clientSentAt: 400, serverNow: 2500, clientReceivedAt: 2000 },
      { clientSentAt: 500, serverNow: 3000, clientReceivedAt: 2600 },
    ];
    expect(estimateClockOffset(samples)).toBe(500);
  });

  it("takes the middle sample of an odd set", () => {
    expect(
      estimateClockOffset([
        { clientSentAt: 0, serverNow: 1010, clientReceivedAt: 20 },
      ])
    ).toBe(1000);
  });
});

describe("votesNeeded", () => {
  it("needs at least one vote, so 1 of 2 phones can skip", () => {
    expect(votesNeeded(0)).toBe(1);
    expect(votesNeeded(1)).toBe(1);
    expect(votesNeeded(2)).toBe(1);
    expect(votesNeeded(3)).toBe(2);
    expect(votesNeeded(10)).toBe(5);
  });
});

describe("singerLoad", () => {
  it("counts pending and on-stage songs for one guest", () => {
    const items = [
      { guestId: "a", status: "on-stage" },
      { guestId: "a", status: "pending" },
      { guestId: "b", status: "pending" },
    ];
    expect(singerLoad(items, "a")).toBe(2);
    expect(singerLoad(items, "c")).toBe(0);
  });
});

describe("waitBeforeSec", () => {
  const base = {
    currentRemainingSec: 60,
    songOnStage: true,
    pendingDurationsSec: [100, 200],
    bumperMs: 15_000,
    scoreMs: 15_000,
  };

  it("adds the current song, its score and this song's bumper", () => {
    expect(waitBeforeSec(base, 0)).toBe(60 + 15 + 15);
  });

  it("adds bumper, song and score for each song ahead", () => {
    expect(waitBeforeSec(base, 2)).toBe(90 + 130 + 230);
  });

  it("skips the score when nothing is on stage", () => {
    expect(
      waitBeforeSec({ ...base, currentRemainingSec: 0, songOnStage: false }, 0)
    ).toBe(15);
  });
});

describe("cheer meter", () => {
  it("fills per tap and caps at 1", () => {
    expect(meterStep(0, 0, 5)).toBeCloseTo(5 * CHEER_RULES.meterFillPerTap);
    expect(meterStep(0.9, 0, 50)).toBe(1);
  });

  it("halves every half-life", () => {
    expect(meterStep(0.8, CHEER_RULES.meterHalfLifeMs, 0)).toBeCloseTo(0.4);
  });
});

describe("applauseStep", () => {
  it("starts only after the meter is held high", () => {
    let s = applauseStep(APPLAUSE_IDLE, 0.8, 0);
    expect(s.on).toBe(false);
    s = applauseStep(s, 0.8, 999);
    expect(s.on).toBe(false);
    s = applauseStep(s, 0.8, 1000);
    expect(s.on).toBe(true);
  });

  it("resets the hold if the meter dips before it fires", () => {
    let s = applauseStep(APPLAUSE_IDLE, 0.8, 0);
    s = applauseStep(s, 0.5, 500);
    expect(s).toEqual({ on: false, armed: true, highSince: null });
  });

  it("needs a drop below the re-arm level before firing again", () => {
    let s: ApplauseState = { on: true, armed: true, highSince: 0 };
    s = applauseStep(s, 0.5, 2000);
    expect(s).toEqual({ on: false, armed: false, highSince: null });
    s = applauseStep(s, 0.9, 3000);
    s = applauseStep(s, 0.9, 5000);
    expect(s.on).toBe(false);
    s = applauseStep(s, 0.5, 5100);
    expect(s.armed).toBe(false);
    s = applauseStep(s, 0.2, 5200);
    expect(s).toEqual(APPLAUSE_IDLE);
  });
});

describe("cheerPoints", () => {
  it("weights breadth and intensity equally up to the max", () => {
    expect(cheerPoints(0, 0)).toBe(0);
    expect(cheerPoints(6, 1)).toBe(CHEER_RULES.scoreMaxPoints);
    expect(cheerPoints(60, 2)).toBe(CHEER_RULES.scoreMaxPoints);
    expect(cheerPoints(3, 0)).toBeCloseTo(CHEER_RULES.scoreMaxPoints / 4);
    expect(cheerPoints(-1, -1)).toBe(0);
  });
});

describe("colorForIndex", () => {
  it("cycles through the palette", () => {
    expect(colorForIndex(0)).toBe(COLORS[0]);
    expect(colorForIndex(COLORS.length + 1)).toBe(COLORS[1]);
    expect(colorForIndex(-1)).toBe(COLORS[COLORS.length - 1]);
  });
});

import { describe, expect, it } from "vitest";
import {
  CROWD_BASELINE_START,
  CROWD_SCORE,
  CrowdBaselineSchema,
  crowdBaselineStep,
  crowdReaction,
  crowdScore,
} from "@karaoke/shared";

describe("crowdReaction", () => {
  it("adds √(taps per minute sung) over the guests", () => {
    expect(crowdReaction([], 120_000)).toBe(0);
    expect(crowdReaction([16, 9], 60_000)).toBe(7);
    expect(crowdReaction([64, 36], 240_000)).toBe(7);
    // Four people with 25 taps each beat one person with 100.
    expect(crowdReaction([25, 25, 25, 25], 60_000)).toBeGreaterThan(
      crowdReaction([100], 60_000)
    );
    expect(crowdReaction([-4, 4], 60_000)).toBe(2);
  });

  it("gives the same reaction for the same cheering rate, however long the song", () => {
    const perMinute = [30, 12, 5];
    const over = (minutes: number) =>
      crowdReaction(
        perMinute.map(rate => rate * minutes),
        minutes * 60_000
      );
    expect(over(2)).toBeCloseTo(over(5));
    expect(over(5)).toBeCloseTo(over(1));
    expect(over(3)).toBeCloseTo(Math.sqrt(30) + Math.sqrt(12) + Math.sqrt(5));
  });

  it("counts a short song as minPlayedMs long", () => {
    expect(crowdReaction([36], 5_000)).toBe(6);
    expect(crowdReaction([36], 0)).toBe(
      crowdReaction([36], CROWD_SCORE.minPlayedMs)
    );
  });
});

describe("crowdScore", () => {
  const base = { songs: 3, level: 10 };

  it("is 0 without a reaction and 75 at the baseline", () => {
    expect(crowdScore(0, base)).toBe(0);
    expect(crowdScore(-1, base)).toBe(0);
    expect(crowdScore(Number.NaN, base)).toBe(0);
    expect(crowdScore(10, base)).toBeCloseTo(75);
    expect(crowdScore(20, base)).toBeCloseTo(93.75);
    expect(crowdScore(5, base)).toBeCloseTo(50);
    expect(crowdScore(1_000, base)).toBeLessThanOrEqual(100);
  });

  it("weighs cheers more in a quiet party, down to minBaseline", () => {
    expect(crowdScore(3, { songs: 3, level: 3 })).toBeGreaterThan(
      crowdScore(3, base)
    );
    const silent = { songs: 9, level: 0 };
    expect(crowdScore(CROWD_SCORE.minBaseline, silent)).toBeCloseTo(75);
  });
});

describe("crowdBaselineStep", () => {
  it("moves fast at first, then by baselineWeight", () => {
    const one = crowdBaselineStep(CROWD_BASELINE_START, 16);
    expect(one).toEqual({ songs: 1, level: 12 });
    const two = crowdBaselineStep(one, 2);
    expect(two.level).toBeCloseTo(12 + (2 - 12) / 3);
    const late = crowdBaselineStep({ songs: 10, level: 8 }, 12);
    expect(late.level).toBe(8 + CROWD_SCORE.baselineWeight * 4);
  });

  it("caps a wild song and never drops below minBaseline", () => {
    const wild = crowdBaselineStep({ songs: 10, level: 4 }, 1_000);
    expect(wild.level).toBe(
      4 + CROWD_SCORE.baselineWeight * (4 * CROWD_SCORE.maxSongRatio - 4)
    );
    const silent = crowdBaselineStep({ songs: 10, level: 8 }, 0);
    expect(silent.level).toBe(
      8 - 8 * CROWD_SCORE.baselineWeight * CROWD_SCORE.silentWeightFactor
    );
    let quiet = CROWD_BASELINE_START;
    for (let i = 0; i < 30; i++) quiet = crowdBaselineStep(quiet, 0);
    expect(quiet.level).toBe(CROWD_SCORE.minBaseline);
    expect(quiet.songs).toBe(30);
  });

  it("starts from a frozen, valid baseline", () => {
    expect(Object.isFrozen(CROWD_BASELINE_START)).toBe(true);
    expect(CrowdBaselineSchema.parse(CROWD_BASELINE_START)).toEqual(
      CROWD_BASELINE_START
    );
  });
});

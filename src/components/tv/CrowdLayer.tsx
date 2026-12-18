"use client";

import { useCallback, useEffect, useState } from "react";
import {
  CHEER_RULES,
  type CheerTick,
  type RoomSnapshot,
} from "@karaoke/shared";
import type { CheerTicks } from "@/party/cheer-ticks";
import { HypeBlast } from "./HypeBlast";

type Floater = {
  key: number;
  emoji: string;
  left: number;
  /** Where it starts rising, in % from the bottom of the screen. */
  bottom: number;
  size: number;
  delayMs: number;
};
export type Crowd = {
  floaters: Floater[];
  meter: number;
  applause: boolean;
  /** The song the blast count belongs to; undefined before the first tick. */
  itemId?: string | null;
  blasts: number;
  /** Key of the hype blast on screen, or 0 for none. */
  blast: number;
};

export const EMPTY_CROWD: Crowd = {
  floaters: [],
  meter: 0,
  applause: false,
  blasts: 0,
  blast: 0,
};

/**
 * True when a tick brings a new hype blast. The first tick a TV sees is only the
 * baseline, so a TV that joins mid-song doesn't replay an old blast.
 */
export function isNewBlast(crowd: Crowd, tick: CheerTick): boolean {
  if (crowd.itemId === undefined) return false;
  const before = tick.queueItemId === crowd.itemId ? crowd.blasts : 0;
  return tick.blasts > before;
}

/** One floater per this many taps in a burst, up to maxFloatersPerBurst. */
const TAPS_PER_FLOATER = 3;
const MAX_FLOATERS_PER_BURST = 4;
/** Floaters in one burst leave a little apart, so they read as several taps. */
const FLOATER_STAGGER_MS = 180;

/** How many floaters a burst of `count` taps sends up. */
export function floatersFor(count: number): number {
  return Math.min(
    MAX_FLOATERS_PER_BURST,
    Math.max(1, Math.ceil(count / TAPS_PER_FLOATER))
  );
}

/**
 * A spot in one of the two side lanes (2-19% or 76-87% across), so most cheers
 * rise beside the lyrics instead of over them. The right lane stops short of the
 * QR code in the top-right corner, which a rising floater would otherwise cross.
 */
export function laneLeft(r: number): number {
  const x = r * 28;
  return x < 17 ? 2 + x : 59 + x;
}

/** About one floater in seven pops up in the middle, for fun. */
export const MIDDLE_SHARE = 0.15;

type Spot = { left: number; bottom: number; scale: number };

/**
 * Where a floater starts: mostly the side lanes, at a spread of heights so the
 * sides fill up; now and then the middle, smaller and from low down, so it
 * crosses the lyrics quickly.
 */
export function floaterSpot(random: () => number = Math.random): Spot {
  if (random() < MIDDLE_SHARE) {
    return { left: 28 + random() * 44, bottom: random() * 8, scale: 0.75 };
  }
  return { left: laneLeft(random()), bottom: 4 + random() * 30, scale: 1 };
}

/**
 * Applies a tick: each burst floats up to four emoji, more and bigger for more
 * taps, scattered over the screen (mostly the sides). The pool keeps the newest tvHeartPoolSize, so a flood recycles the oldest.
 */
export function applyTick(
  crowd: Crowd,
  tick: CheerTick,
  nextKey: () => number,
  random: () => number = Math.random
): Crowd {
  const added = tick.bursts.flatMap(b =>
    Array.from({ length: floatersFor(b.count) }, (_, i) => {
      const spot = floaterSpot(random);
      return {
        key: nextKey(),
        emoji: b.emoji,
        left: spot.left,
        bottom: spot.bottom,
        size: Math.min(4, 2.5 + b.count / 20) * spot.scale,
        delayMs: i * FLOATER_STAGGER_MS,
      };
    })
  );
  return {
    floaters: [...crowd.floaters, ...added].slice(-CHEER_RULES.tvHeartPoolSize),
    meter: tick.meter,
    applause: tick.applause,
    itemId: tick.queueItemId,
    blasts: tick.blasts,
    blast: isNewBlast(crowd, tick) ? nextKey() : crowd.blast,
  };
}

/** Takes a floater out once its animation has finished. */
export function dropFloater(crowd: Crowd, key: number): Crowd {
  return { ...crowd, floaters: crowd.floaters.filter(f => f.key !== key) };
}

function useCrowd(ticks: CheerTicks) {
  const [crowd, setCrowd] = useState(EMPTY_CROWD);
  useEffect(() => {
    let key = 0;
    return ticks.subscribe(tick =>
      setCrowd(c => applyTick(c, tick, () => ++key))
    );
  }, [ticks]);
  const done = useCallback(
    (key: number) => setCrowd(c => dropFloater(c, key)),
    []
  );
  const blastDone = useCallback(() => setCrowd(c => ({ ...c, blast: 0 })), []);
  return { ...crowd, done, blastDone };
}

function Floaters({
  floaters,
  done,
}: {
  floaters: Floater[];
  done(key: number): void;
}) {
  return (
    <div className="absolute inset-0">
      {floaters.map(f => (
        <span
          key={f.key}
          data-testid="cheer-floater"
          aria-hidden
          onAnimationEnd={() => done(f.key)}
          className="animate-float-up absolute -translate-x-1/2"
          style={{
            left: `${f.left}%`,
            bottom: `${f.bottom}%`,
            fontSize: `${f.size}rem`,
            animationDelay: `${f.delayMs}ms`,
          }}
        >
          {f.emoji}
        </span>
      ))}
    </div>
  );
}

function Meter({ meter }: { meter: number }) {
  return (
    <div className="absolute bottom-24 left-6 flex flex-col items-center gap-2">
      <span aria-hidden className="text-2xl">
        {meter >= CHEER_RULES.applauseOnLevel ? "🔥" : "📣"}
      </span>
      <div
        data-testid="cheer-meter"
        role="meter"
        aria-label="Hype meter"
        aria-valuemin={0}
        aria-valuemax={1}
        aria-valuenow={Math.round(meter * 100) / 100}
        className="relative h-48 w-3 overflow-hidden rounded-full bg-gray-800/80"
      >
        <div
          className="absolute bottom-0 w-full rounded-full bg-gradient-to-t from-pink-500 to-yellow-300 transition-[height] duration-150"
          style={{ height: `${meter * 100}%` }}
        />
        <div
          aria-hidden
          className="absolute inset-x-0 border-t-2 border-dashed border-yellow-200/80"
          style={{ bottom: `${CHEER_RULES.hypeBlastLevel * 100}%` }}
        />
      </div>
      <span className="w-16 text-center text-xs font-bold uppercase leading-tight text-yellow-200">
        Fill to blow up
      </span>
    </div>
  );
}

/** Floating cheers, the crowd meter and applause over every TV phase. */
export function CrowdLayer({
  ticks,
  snapshot,
}: {
  ticks: CheerTicks;
  snapshot: RoomSnapshot;
}) {
  const { floaters, meter, applause, blast, blasts, done, blastDone } =
    useCrowd(ticks);
  const vote = snapshot.skipVote;
  const singer = snapshot.currentItem?.singer.name ?? null;
  return (
    <div className="pointer-events-none absolute inset-0 z-30 overflow-hidden">
      <Floaters floaters={floaters} done={done} />
      {snapshot.phase.phase === "song" && <Meter meter={meter} />}
      {applause && (
        <p
          data-testid="applause"
          role="status"
          className="absolute inset-x-0 top-44 mx-auto w-fit motion-safe:animate-pulse rounded-full bg-black/60 px-8 py-2 text-5xl font-extrabold text-yellow-300"
        >
          👏 Applause! 👏
        </p>
      )}
      {blast > 0 && (
        <HypeBlast
          key={blast}
          count={blasts}
          singer={singer}
          onDone={blastDone}
        />
      )}
      {vote && vote.votes > 0 && (
        <p
          data-testid="tv-skip-votes"
          className="absolute bottom-6 left-6 rounded-lg bg-gray-900/80 px-3 py-1 text-lg text-gray-300"
        >
          Skip votes: {vote.votes} of {vote.needed}
        </p>
      )}
    </div>
  );
}

"use client";

import { useEffect, useState } from "react";
import {
  CHEER_RULES,
  type CheerTick,
  type RoomSnapshot,
} from "@karaoke/shared";
import type { CheerTicks } from "@/party/cheer-ticks";

type Floater = { key: number; emoji: string; left: number; size: number };
type Crowd = { floaters: Floater[]; meter: number; applause: boolean };

const EMPTY: Crowd = { floaters: [], meter: 0, applause: false };

/**
 * Applies a tick: each burst floats one emoji up, bigger for more taps. The pool
 * keeps the newest tvHeartPoolSize, so a flood recycles the oldest.
 */
export function applyTick(
  crowd: Crowd,
  tick: CheerTick,
  nextKey: () => number,
  random: () => number = Math.random
): Crowd {
  const added = tick.bursts.map(b => ({
    key: nextKey(),
    emoji: b.emoji,
    left: 5 + random() * 90,
    size: Math.min(4, 2 + b.count / 10),
  }));
  return {
    floaters: [...crowd.floaters, ...added].slice(-CHEER_RULES.tvHeartPoolSize),
    meter: tick.meter,
    applause: tick.applause,
  };
}

function useCrowd(ticks: CheerTicks): Crowd {
  const [crowd, setCrowd] = useState(EMPTY);
  useEffect(() => {
    let key = 0;
    return ticks.subscribe(tick =>
      setCrowd(c => applyTick(c, tick, () => ++key))
    );
  }, [ticks]);
  return crowd;
}

/** Floating cheers, the crowd meter and applause over every TV phase. */
export function CrowdLayer({
  ticks,
  snapshot,
}: {
  ticks: CheerTicks;
  snapshot: RoomSnapshot;
}) {
  const { floaters, meter, applause } = useCrowd(ticks);
  const vote = snapshot.skipVote;
  return (
    <div className="pointer-events-none absolute inset-0 z-30 overflow-hidden">
      {floaters.map(f => (
        <span
          key={f.key}
          data-testid="cheer-floater"
          aria-hidden
          className="animate-float-up absolute bottom-0"
          style={{ left: `${f.left}%`, fontSize: `${f.size}rem` }}
        >
          {f.emoji}
        </span>
      ))}
      {snapshot.phase.phase === "song" && (
        <div
          data-testid="cheer-meter"
          role="meter"
          aria-label="Crowd meter"
          aria-valuemin={0}
          aria-valuemax={1}
          aria-valuenow={Math.round(meter * 100) / 100}
          className="absolute bottom-24 left-6 h-48 w-3 overflow-hidden rounded-full bg-gray-800"
        >
          <div
            className="absolute bottom-0 w-full rounded-full bg-gradient-to-t from-pink-500 to-yellow-300 transition-[height] duration-150"
            style={{ height: `${meter * 100}%` }}
          />
        </div>
      )}
      {applause && (
        <p
          data-testid="applause"
          className="absolute inset-x-0 top-1/4 text-center text-6xl font-extrabold text-yellow-300 drop-shadow-lg"
        >
          👏 Applause! 👏
        </p>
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

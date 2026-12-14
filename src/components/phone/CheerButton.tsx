"use client";

import { useRef, useState } from "react";
import type { CheerEmoji } from "@karaoke/shared";

/** At most this many tap pops float over one button at a time. */
const MAX_POPS = 6;

type CheerButtonProps = {
  emoji: CheerEmoji;
  testId: string;
  className: string;
  onCheer(emoji: CheerEmoji): void;
};

/**
 * One cheer button. Each tap pops a small copy of the emoji out of the button, so
 * the guest sees every tap land. touch-manipulation keeps fast taps from turning
 * into a double-tap zoom, and select-none keeps a long press from selecting text.
 */
export function CheerButton({
  emoji,
  testId,
  className,
  onCheer,
}: CheerButtonProps) {
  const [pops, setPops] = useState<number[]>([]);
  const nextKey = useRef(0);
  const tap = () => {
    const key = ++nextKey.current;
    setPops(p => [...p, key].slice(-MAX_POPS));
    onCheer(emoji);
  };
  return (
    <button
      type="button"
      data-testid={testId}
      aria-label={`Cheer ${emoji}`}
      onClick={tap}
      className={`relative touch-manipulation select-none transition-transform active:scale-90 focus:ring-2 focus:ring-white ${className}`}
    >
      {emoji}
      {pops.map(key => (
        <span
          key={key}
          data-testid="cheer-pop"
          aria-hidden
          onAnimationEnd={() => setPops(p => p.filter(k => k !== key))}
          className="animate-cheer-pop pointer-events-none absolute left-1/2 top-0 text-2xl"
        >
          {emoji}
        </span>
      ))}
    </button>
  );
}

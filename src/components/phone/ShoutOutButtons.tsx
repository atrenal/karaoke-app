"use client";

import { useEffect, useState } from "react";
import {
  SHOUT_OUTS,
  SHOUT_OUT_LABELS,
  SHOUT_OUT_RULES,
  type ShoutOut,
} from "@karaoke/shared";

/** After a shout-out the buttons rest this long, about the guest's refill pace. */
export const SHOUT_REST_MS = SHOUT_OUT_RULES.guestRefillMs / 2;

/**
 * Phrases for the singer ("You got this!") that pop up on the TV with the guest's
 * name. A row that scrolls sideways on the cheer pad, a wrapped grid on the cheer
 * page. The buttons rest briefly after each one, matching the server's limit.
 */
export function ShoutOutButtons({
  onShoutOut,
  big = false,
}: {
  onShoutOut(shout: ShoutOut): void;
  big?: boolean;
}) {
  const [sent, setSent] = useState<ShoutOut | null>(null);
  useEffect(() => {
    if (!sent) return;
    const id = setTimeout(() => setSent(null), SHOUT_REST_MS);
    return () => clearTimeout(id);
  }, [sent]);
  const send = (shout: ShoutOut) => {
    onShoutOut(shout);
    setSent(shout);
  };
  return (
    <div
      data-testid="shout-outs"
      role="group"
      aria-label="Shout-outs for the TV"
      className={
        big
          ? "grid grid-cols-2 gap-2"
          : "-mx-4 flex gap-2 overflow-x-auto px-4 pb-1 [scrollbar-width:none]"
      }
    >
      {SHOUT_OUTS.map(shout => {
        const { icon, text } = SHOUT_OUT_LABELS[shout];
        return (
          <button
            key={shout}
            type="button"
            data-testid="shout-out-button"
            onClick={() => send(shout)}
            disabled={sent !== null}
            className={`shrink-0 touch-manipulation select-none whitespace-nowrap rounded-full bg-black/25 font-semibold transition-opacity disabled:opacity-40 focus:ring-2 focus:ring-white ${big ? "px-3 py-3 text-base" : "px-3 py-1.5 text-sm"}`}
          >
            <span aria-hidden>{icon}</span>{" "}
            {sent === shout ? "Sent to the TV!" : text}
          </button>
        );
      })}
    </div>
  );
}

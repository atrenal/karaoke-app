"use client";

import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type CSSProperties,
} from "react";
import {
  SHOUT_OUT_LABELS,
  type RoomSnapshot,
  type ShoutOutEvent,
} from "@karaoke/shared";
import type { ShoutOutEvents } from "@/party/cheer-ticks";

/** At most this many shout-outs on screen; a new one pushes out the oldest. */
export const MAX_BUBBLES = 6;

export type Bubble = {
  key: number;
  icon: string;
  text: string;
  from: string;
  color: string;
  /** Which side column, and where in it (% from the top). */
  side: "left" | "right";
  top: number;
  tilt: number;
};

/**
 * Where a shout-out lands: the side columns take turns, so the middle stays for
 * the lyrics, at a height between the corner badges (top) and the hype meter and
 * next-up list (bottom), with a slight tilt.
 */
export function placeBubble(
  seq: number,
  random: () => number = Math.random
): Pick<Bubble, "side" | "top" | "tilt"> {
  return {
    side: seq % 2 === 0 ? "left" : "right",
    top: 20 + random() * 32,
    tilt: Math.round(random() * 10 - 5),
  };
}

/** A bubble for an event, named after the guest (or "Someone" if they've left). */
export function bubbleFor(
  event: ShoutOutEvent,
  snapshot: RoomSnapshot,
  random: () => number = Math.random
): Bubble {
  const guest = snapshot.guests.find(g => g.id === event.guestId);
  const { icon, text } = SHOUT_OUT_LABELS[event.shout];
  return {
    key: event.seq,
    icon,
    text,
    from: guest ? `${guest.avatarEmoji} ${guest.name}` : "Someone",
    color: guest?.color ?? "#db2777",
    ...placeBubble(event.seq, random),
  };
}

function useBubbles(shoutOuts: ShoutOutEvents, snapshot: RoomSnapshot) {
  const [bubbles, setBubbles] = useState<Bubble[]>([]);
  // The latest snapshot names the guest, without resubscribing on every one.
  const latest = useRef(snapshot);
  useEffect(() => {
    latest.current = snapshot;
  }, [snapshot]);
  useEffect(
    () =>
      shoutOuts.subscribe(event => {
        const bubble = bubbleFor(event, latest.current);
        setBubbles(b => [...b, bubble].slice(-MAX_BUBBLES));
      }),
    [shoutOuts]
  );
  const done = useCallback(
    (key: number) => setBubbles(b => b.filter(x => x.key !== key)),
    []
  );
  return { bubbles, done };
}

/** Guests' shout-outs for the singer, in speech bubbles down the sides of the TV. */
export function ShoutOutLayer({
  shoutOuts,
  snapshot,
}: {
  shoutOuts: ShoutOutEvents;
  snapshot: RoomSnapshot;
}) {
  const { bubbles, done } = useBubbles(shoutOuts, snapshot);
  return (
    <div className="pointer-events-none absolute inset-0 z-30 overflow-hidden">
      {bubbles.map(b => (
        <div
          key={b.key}
          data-testid="tv-shout-out"
          role="status"
          onAnimationEnd={() => done(b.key)}
          className={`animate-shout-out absolute flex max-w-[22vw] flex-col gap-1 rounded-3xl border-4 bg-white px-5 py-3 text-gray-900 shadow-2xl ${b.side === "left" ? "left-[2vw] rounded-bl-md" : "right-[2vw] rounded-br-md"}`}
          style={
            {
              top: `${b.top}%`,
              borderColor: b.color,
              "--tilt": `${b.tilt}deg`,
            } as CSSProperties
          }
        >
          <p className="text-[3.2vmin] font-black leading-tight">
            <span aria-hidden>{b.icon}</span> {b.text}
          </p>
          <p className="truncate text-[2.2vmin] font-semibold text-gray-600">
            {b.from}
          </p>
        </div>
      ))}
    </div>
  );
}

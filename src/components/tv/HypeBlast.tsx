"use client";

import { useEffect, useMemo, type CSSProperties } from "react";

/** How long the blast stays on screen; matches the hype-title animation. */
export const HYPE_BLAST_MS = 3_400;

const SPARKS = 36;
const SPARK_EMOJIS = ["🔥", "⭐", "🎉", "✨", "🎤", "💥", "🎶", "❤️"];
const SHOUTS = [
  "ON FIRE!",
  "THE CROWD GOES WILD!",
  "ENCORE!",
  "LEGENDARY!",
  "SUPERSTAR!",
];

/** The shout for a song's `n`th blast (1-based): a different one each time. */
export function shoutFor(n: number): string {
  return SHOUTS[(Math.max(1, n) - 1) % SHOUTS.length];
}

type Spark = { emoji: string; style: CSSProperties };

/** Sparks fly out from the middle in every direction, at a spread of distances. */
export function makeSparks(random: () => number = Math.random): Spark[] {
  return Array.from({ length: SPARKS }, (_, i) => {
    const angle = (i / SPARKS) * Math.PI * 2 + random() * 0.4;
    const distance = 30 + random() * 25;
    return {
      emoji: SPARK_EMOJIS[i % SPARK_EMOJIS.length],
      style: {
        "--dx": `${Math.cos(angle) * distance}vw`,
        "--dy": `${Math.sin(angle) * distance}vh`,
        "--rot": `${Math.round(random() * 720 - 360)}deg`,
        fontSize: `${2 + random() * 2.5}rem`,
        animationDelay: `${Math.round(random() * 250)}ms`,
      } as CSSProperties,
    };
  });
}

type HypeBlastProps = {
  /** Which blast of the song this is (1-based), to vary the shout. */
  count: number;
  singer: string | null;
  onDone(): void;
};

/**
 * The full-screen VFX when the crowd fills the hype meter: a flash, a shockwave
 * and sparks flying out of the middle, with the shout and the singer's line in
 * the left and right columns so the lyrics in the middle stay readable. With
 * reduced motion only the text shows.
 */
export function HypeBlast({ count, singer, onDone }: HypeBlastProps) {
  const sparks = useMemo(() => makeSparks(), []);
  useEffect(() => {
    const id = setTimeout(onDone, HYPE_BLAST_MS);
    return () => clearTimeout(id);
  }, [onDone]);
  return (
    <div
      data-testid="hype-blast"
      role="status"
      className="pointer-events-none fixed inset-0 z-40 overflow-hidden"
    >
      <div className="animate-hype-flash absolute inset-0 bg-[radial-gradient(circle,rgba(253,224,71,0.95)_0%,rgba(236,72,153,0.7)_35%,rgba(88,28,135,0)_70%)]" />
      <div className="animate-hype-ring absolute left-1/2 top-1/2 h-[30vmin] w-[30vmin] rounded-full border-[1.5vmin] border-yellow-300 motion-reduce:hidden" />
      {sparks.map((s, i) => (
        <span
          key={i}
          aria-hidden
          className="animate-hype-spark absolute left-1/2 top-1/2 motion-reduce:hidden"
          style={s.style}
        >
          {s.emoji}
        </span>
      ))}
      <div className="absolute inset-y-0 left-0 flex w-[22vw] items-center justify-center p-[2vmin]">
        <div
          data-testid="hype-blast-shout"
          className="animate-hype-title flex flex-col items-center gap-[1.5vmin] rounded-[3vmin] bg-black/80 px-[2.5vmin] py-[3vmin] text-center shadow-[0_0_6vmin_rgba(236,72,153,0.6)]"
        >
          <span aria-hidden className="text-[8vmin] leading-none">
            🔥
          </span>
          <p className="text-[6.5vmin] font-black uppercase leading-[0.95] tracking-tight text-yellow-300 [overflow-wrap:anywhere] [text-shadow:0_0_2vmin_rgba(236,72,153,0.9),0_0.6vmin_0_rgba(0,0,0,0.6)]">
            {shoutFor(count)}
          </p>
        </div>
      </div>
      <div className="absolute inset-y-0 right-0 flex w-[22vw] items-center justify-center p-[2vmin]">
        <div
          data-testid="hype-blast-singer"
          className="animate-hype-title flex flex-col items-center gap-[1.5vmin] rounded-[3vmin] bg-black/80 px-[2.5vmin] py-[3vmin] text-center shadow-[0_0_6vmin_rgba(236,72,153,0.6)]"
        >
          <span aria-hidden className="text-[8vmin] leading-none">
            🎤
          </span>
          <p className="text-[4.5vmin] font-bold leading-tight text-white [overflow-wrap:anywhere]">
            {singer ? `The crowd loves ${singer}!` : "The crowd loves this!"}
          </p>
        </div>
      </div>
    </div>
  );
}

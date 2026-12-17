"use client";

// What the TV does while a YouTube song should be playing but isn't.
import { useEffect, useRef, useState } from "react";
import { YT_STATE, pageHasBeenActive } from "@/party/youtube";
import { soundAutoplayAllowed } from "@/party/sound";

/** Not playing for this long while it should be: the song fails. */
export const STALL_LIMIT_MS = 45_000;
/** Should be playing but isn't by then: the browser blocked autoplay. */
const BLOCKED_AFTER_MS = 3_000;

/**
 * A song that should play but whose video hasn't played for this long (stuck
 * buffering, or autoplay blocked and nobody tapped) fails, so the party moves on.
 */
export function useStall(
  state: number,
  shouldPlay: boolean,
  onStall: () => void
) {
  const stall = useRef(onStall);
  stall.current = onStall;
  // Measured from the last moment it played (or wasn't meant to), so buffering
  // that flaps between states can't keep putting the failure off.
  const okAt = useRef(Date.now());
  const fine = !shouldPlay || state === YT_STATE.playing;
  if (fine) okAt.current = Date.now();
  useEffect(() => {
    if (fine) return;
    const check = setInterval(() => {
      if (Date.now() - okAt.current >= STALL_LIMIT_MS) stall.current();
    }, 1_000);
    return () => clearInterval(check);
  }, [fine]);
}

/** Should be moving but the video hasn't started: the browser blocked autoplay. */
export function useBlocked(state: number, shouldPlay: boolean): boolean {
  const [blocked, setBlocked] = useState(false);
  useEffect(() => {
    setBlocked(false);
    const moving = state === YT_STATE.playing || state === YT_STATE.buffering;
    if (moving || !shouldPlay) return;
    const timer = setTimeout(() => setBlocked(true), BLOCKED_AFTER_MS);
    return () => clearTimeout(timer);
  }, [state, shouldPlay]);
  return blocked;
}

export function TapToStart({ onTap }: { onTap(): void }) {
  return (
    <div className="absolute inset-x-0 bottom-40 z-30 flex justify-center">
      <button
        type="button"
        data-testid="youtube-unblock"
        onClick={onTap}
        className="rounded-full bg-purple-600 px-8 py-4 text-2xl font-semibold text-white focus:ring-4 focus:ring-purple-300"
      >
        ▶ Tap to start the video
      </button>
    </div>
  );
}

/**
 * True once the browser lets the page play sound: at load if the site may autoplay
 * sound or someone already clicked or pressed a key on it, or from their first
 * click, tap or key press.
 */
export function useSoundAllowed(): boolean {
  const [allowed, setAllowed] = useState(pageHasBeenActive);
  useEffect(() => {
    if (allowed) return;
    let live = true;
    void soundAutoplayAllowed().then(yes => live && yes && setAllowed(true));
    const allow = () => setAllowed(true);
    const events = ["pointerdown", "keydown"] as const;
    for (const e of events) window.addEventListener(e, allow, true);
    return () => {
      live = false;
      for (const e of events) window.removeEventListener(e, allow, true);
    };
  }, [allowed]);
  return allowed;
}

/**
 * The video plays, muted, until someone clicks or presses a key on the TV, or for
 * good once the browser lets this site autoplay sound.
 */
export function SoundHint() {
  return (
    <div
      data-testid="youtube-sound-hint"
      className="absolute inset-x-0 top-6 z-30 flex justify-center"
    >
      <div className="rounded-2xl bg-black/70 px-6 py-3 text-center text-white">
        <p className="text-xl">
          🔇 Click or press any key on this screen to turn the sound on
        </p>
        <p className="mt-1 text-sm text-gray-300">
          To always start with sound, allow sound for this site in the
          browser&rsquo;s site settings
        </p>
      </div>
    </div>
  );
}

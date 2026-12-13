"use client";

import { useEffect, useRef, useState } from "react";
import { positionAt, type PhaseState } from "@karaoke/shared";
import { DEMO_AUDIO_URL } from "@/party/demoSong";

/** Re-seek the audio when it drifts this far from the server clock. */
export const DRIFT_SEC = 0.5;

type Clock = NonNullable<PhaseState["clock"]>;

type Props = {
  clock: Clock;
  serverNow: number;
  durationSec: number;
  volume: number;
  muted: boolean;
};

/** Keeps the element on the server clock: playing or paused, at the right second. */
function follow(audio: HTMLAudioElement, props: Props, onBlocked: () => void) {
  const { clock, serverNow, durationSec, volume, muted } = props;
  audio.volume = muted ? 0 : volume;
  const target = positionAt(clock, serverNow, durationSec);
  if (Math.abs(audio.currentTime - target) > DRIFT_SEC) {
    audio.currentTime = target;
  }
  if (clock.rate === 0 || target >= durationSec) {
    if (!audio.paused) audio.pause();
    return;
  }
  if (audio.paused) {
    audio.play().catch(onBlocked);
  }
}

/**
 * The demo song's backing track on the main TV. The server clock leads; the audio
 * follows it, so pause, seek, volume and skip from the host all apply. A browser
 * that blocks autoplay gets a button, since only a tap can start sound.
 */
export function DemoAudio(props: Props) {
  const ref = useRef<HTMLAudioElement>(null);
  const [blocked, setBlocked] = useState(false);

  useEffect(() => {
    if (ref.current) follow(ref.current, props, () => setBlocked(true));
  });

  useEffect(() => {
    const audio = ref.current;
    return () => audio?.pause();
  }, []);

  const unblock = () => {
    setBlocked(false);
    ref.current?.play().catch(() => setBlocked(true));
  };

  return (
    <>
      <audio
        ref={ref}
        data-testid="demo-audio"
        src={DEMO_AUDIO_URL}
        preload="auto"
      />
      {blocked && (
        <button
          type="button"
          data-testid="demo-audio-unblock"
          onClick={unblock}
          className="rounded-full bg-purple-600 px-8 py-4 text-2xl font-semibold text-white focus:ring-4 focus:ring-purple-300"
        >
          🔊 Tap to turn on the music
        </button>
      )}
    </>
  );
}

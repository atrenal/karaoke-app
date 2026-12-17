"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import {
  SOUNDS,
  SOUND_LABELS,
  type RoomSnapshot,
  type Sound,
} from "@karaoke/shared";
import type { SoundEvents } from "@/party/cheer-ticks";
import {
  createSamplePlayer,
  type SamplePlayer,
} from "@/party/soundboard-samples";

/** How long the "who played what" chip stays up. */
export const SOUND_CHIP_MS = 2_500;

type Chip = { key: number; sound: Sound; name: string };

/**
 * One AudioContext and sample player for the page. Browsers keep the context
 * suspended until someone has interacted with the page, so any key or tap on the TV
 * makes and resumes it (and starts loading the sounds). Until then a sound is
 * dropped, not queued: a suspended context's clock is frozen, so queued sounds would
 * all blast at once on the first tap.
 */
function useAudio(): () => SamplePlayer | null {
  const context = useRef<AudioContext | null>(null);
  const player = useRef<SamplePlayer | null>(null);
  const ensure = useCallback(() => {
    if (typeof window.AudioContext !== "function") return null;
    if (!context.current) {
      context.current = new window.AudioContext();
      player.current = createSamplePlayer(context.current);
      player.current.preload(SOUNDS);
    }
    return context.current;
  }, []);
  useEffect(() => {
    const resume = () => void ensure()?.resume();
    window.addEventListener("pointerdown", resume);
    window.addEventListener("keydown", resume);
    return () => {
      window.removeEventListener("pointerdown", resume);
      window.removeEventListener("keydown", resume);
      void context.current?.close();
    };
  }, [ensure]);
  return useCallback(() => {
    const ac = ensure();
    if (!ac || ac.state === "running") return player.current;
    void ac.resume();
    return null;
  }, [ensure]);
}

/**
 * Plays guests' soundboard sounds (main TV only, at the room volume, silent while
 * muted) and shows who played which one on every TV.
 */
export function SoundboardPlayer({
  sounds,
  snapshot,
}: {
  sounds: SoundEvents;
  snapshot: RoomSnapshot;
}) {
  const [chip, setChip] = useState<Chip | null>(null);
  const audio = useAudio();
  const latest = useRef(snapshot);
  latest.current = snapshot;

  useEffect(
    () =>
      sounds.subscribe(event => {
        const s = latest.current;
        if (!s.rules.soundboard) return;
        const guest = s.guests.find(g => g.id === event.guestId);
        setChip({
          key: event.seq,
          sound: event.sound,
          name: guest?.name ?? "",
        });
        const audible = s.you.tvRole === "main" && !s.phase.muted;
        const player = audible ? audio() : null;
        if (player) void player.play(event.sound, s.phase.volume);
      }),
    [sounds, audio]
  );

  useEffect(() => {
    if (!chip) return;
    const id = setTimeout(() => setChip(null), SOUND_CHIP_MS);
    return () => clearTimeout(id);
  }, [chip]);

  if (!chip) return null;
  const label = SOUND_LABELS[chip.sound];
  return (
    <p
      key={chip.key}
      data-testid="tv-sound-chip"
      role="status"
      className="pointer-events-none absolute bottom-6 left-1/2 z-30 -translate-x-1/2 rounded-full bg-gray-900/80 px-5 py-2 text-xl text-white"
    >
      <span aria-hidden>{label.icon}</span> {label.name}
      {chip.name && <span className="text-gray-400"> · {chip.name}</span>}
    </p>
  );
}

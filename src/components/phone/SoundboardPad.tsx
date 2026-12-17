"use client";

import { useEffect, useState } from "react";
import {
  SOUNDBOARD_RULES,
  SOUNDS,
  SOUND_LABELS,
  type RoomSnapshot,
  type Sound,
} from "@karaoke/shared";
import type { PartyConnection } from "@/party/connection";

/** After a tap the buttons rest this long, matching the room's gap between sounds. */
export const SOUND_REST_MS = SOUNDBOARD_RULES.roomGapMs;

/**
 * Sound buttons that play on the TV, shown only while the host has the soundboard
 * on. The server rate-limits them; the buttons rest briefly after each tap so
 * nobody wonders why a second tap did nothing.
 */
export function SoundboardPad({
  connection,
  snapshot,
}: {
  connection: PartyConnection;
  snapshot: RoomSnapshot;
}) {
  const [resting, setResting] = useState(false);
  useEffect(() => {
    if (!resting) return;
    const id = setTimeout(() => setResting(false), SOUND_REST_MS);
    return () => clearTimeout(id);
  }, [resting]);
  if (!snapshot.rules.soundboard) return null;
  const play = (sound: Sound) => {
    connection.playSound(sound);
    setResting(true);
  };
  return (
    <section
      data-testid="soundboard"
      aria-label="Soundboard"
      className="bg-gray-900 px-4 py-2 text-white"
    >
      <h2 className="mb-1 text-xs uppercase tracking-wide text-gray-400">
        Sounds on the TV
      </h2>
      <div className="grid grid-cols-5 gap-2">
        {SOUNDS.map(sound => (
          <button
            key={sound}
            type="button"
            data-testid="sound-button"
            onClick={() => play(sound)}
            disabled={resting}
            className="flex touch-manipulation select-none flex-col items-center rounded-xl bg-white/10 px-0.5 py-1 text-center text-xs leading-tight transition-opacity disabled:opacity-40 focus:ring-2 focus:ring-purple-400"
          >
            <span aria-hidden className="text-xl">
              {SOUND_LABELS[sound].icon}
            </span>
            {SOUND_LABELS[sound].name}
          </button>
        ))}
      </div>
    </section>
  );
}

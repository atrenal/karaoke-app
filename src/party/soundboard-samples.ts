// Soundboard sounds: short CC0 recordings in public/sounds/ (credits in
// public/sounds/CREDITS.md). The TV fetches and decodes each one once, then plays it
// through the Web Audio API so overlapping sounds and the room volume just work.
import type { Sound } from "@karaoke/shared";

/** The part of AudioContext the player uses, so tests can pass a fake. */
export type Audio = Pick<
  AudioContext,
  | "currentTime"
  | "state"
  | "destination"
  | "createGain"
  | "createBufferSource"
  | "decodeAudioData"
>;

/** Fetches a sound file's bytes; tests pass their own. */
export type Load = (url: string) => Promise<ArrayBuffer>;

export const soundUrl = (sound: Sound) => `/sounds/${sound}.mp3`;

const fetchBytes: Load = async url => {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`${url}: HTTP ${res.status}`);
  return res.arrayBuffer();
};

export type SamplePlayer = {
  /** Starts fetching and decoding these sounds so the first tap plays at once. */
  preload: (sounds: readonly Sound[]) => void;
  /** Plays `sound` at `volume` (0..1); false if its file could not be loaded. */
  play: (sound: Sound, volume: number) => Promise<boolean>;
};

export function createSamplePlayer(
  ac: Audio,
  load: Load = fetchBytes
): SamplePlayer {
  const buffers = new Map<Sound, Promise<AudioBuffer | null>>();
  const buffer = (sound: Sound) => {
    let pending = buffers.get(sound);
    if (!pending) {
      pending = load(soundUrl(sound))
        .then(bytes => ac.decodeAudioData(bytes))
        .catch(() => {
          buffers.delete(sound); // try again on the next tap
          return null;
        });
      buffers.set(sound, pending);
    }
    return pending;
  };
  return {
    preload: sounds => sounds.forEach(sound => void buffer(sound)),
    play: async (sound, volume) => {
      const decoded = await buffer(sound);
      if (!decoded) return false;
      const gain = ac.createGain();
      gain.gain.value = Math.max(0, Math.min(1, volume));
      gain.connect(ac.destination);
      const source = ac.createBufferSource();
      source.buffer = decoded;
      source.connect(gain);
      source.start();
      return true;
    },
  };
}

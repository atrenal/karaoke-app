// Soundboard sounds: short CC0 / CC BY recordings in public/sounds/ (credits in
// public/sounds/CREDITS.md). The TV fetches and decodes each one once, then plays it
// through the Web Audio API. Up to ~4 clips can overlap (they run 0.8-5.8 s and the
// room lets one start every 1.5 s), so every sound goes through one shared master
// chain: a headroom gain, then a compressor set as a limiter, so stacked crowd clips
// don't clip over the song.
import type { Sound } from "@karaoke/shared";

/** The part of AudioContext the player uses, so tests can pass a fake. */
export type Audio = Pick<
  AudioContext,
  | "currentTime"
  | "state"
  | "destination"
  | "createGain"
  | "createBufferSource"
  | "createDynamicsCompressor"
  | "decodeAudioData"
>;

/** Fetches a sound file's bytes; tests pass their own. */
export type Load = (url: string) => Promise<ArrayBuffer>;

export const soundUrl = (sound: Sound) => `/sounds/${sound}.mp3`;

/** A sound not decoded this long after its tap is dropped, not played late. */
export const STALE_SOUND_MS = 1_000;

/** Level of the shared bus before the limiter: room for two clips at full volume. */
export const MASTER_HEADROOM = 0.5;

/** Resolves to `promise`'s value, or to null if it takes longer than `ms`. */
function within<T>(promise: Promise<T | null>, ms: number): Promise<T | null> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<null>(resolve => {
    timer = setTimeout(() => resolve(null), ms);
  });
  return Promise.race([promise, late]).finally(() => clearTimeout(timer));
}

/** Headroom gain into a fast, hard compressor (a limiter) into the speakers. */
function masterChain(ac: Audio): AudioNode {
  const limiter = ac.createDynamicsCompressor();
  limiter.threshold.value = -6;
  limiter.knee.value = 0;
  limiter.ratio.value = 20;
  limiter.attack.value = 0.003;
  limiter.release.value = 0.25;
  limiter.connect(ac.destination);
  const headroom = ac.createGain();
  headroom.gain.value = MASTER_HEADROOM;
  headroom.connect(limiter);
  return headroom;
}

const fetchBytes: Load = async url => {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`${url}: HTTP ${res.status}`);
  return res.arrayBuffer();
};

export type SamplePlayer = {
  /** Starts fetching and decoding these sounds so the first tap plays at once. */
  preload: (sounds: readonly Sound[]) => void;
  /**
   * Plays `sound` at `volume` (0..1). False, and silent, if its file could not be
   * loaded or was not ready within STALE_SOUND_MS of the call.
   */
  play: (sound: Sound, volume: number) => Promise<boolean>;
};

export function createSamplePlayer(
  ac: Audio,
  load: Load = fetchBytes
): SamplePlayer {
  const buffers = new Map<Sound, Promise<AudioBuffer | null>>();
  let master: AudioNode | null = null;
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
      const decoded = await within(buffer(sound), STALE_SOUND_MS);
      if (!decoded) return false;
      master ??= masterChain(ac);
      const gain = ac.createGain();
      gain.gain.value = Math.max(0, Math.min(1, volume));
      gain.connect(master);
      const source = ac.createBufferSource();
      source.buffer = decoded;
      source.connect(gain);
      source.start();
      return true;
    },
  };
}

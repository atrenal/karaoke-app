// Soundboard sounds, made on the TV with the Web Audio API: no audio files to ship
// or license. Each sound is a few oscillators and noise bursts, under 3 s long.
import type { Sound } from "@karaoke/shared";

/** The part of AudioContext the synth uses, so tests can pass a fake. */
export type Audio = Pick<
  AudioContext,
  | "currentTime"
  | "state"
  | "sampleRate"
  | "destination"
  | "createBuffer"
  | "createBufferSource"
  | "createGain"
  | "createOscillator"
  | "createBiquadFilter"
>;

type Out = AudioNode;

/**
 * A gain node wired to `out`: a fast attack, then an exponential decay over
 * `length`, or (held) a steady level with a short release at the end.
 */
function envelope(
  ac: Audio,
  out: Out,
  at: number,
  shape: { peak: number; length: number; held?: boolean }
) {
  const gain = ac.createGain();
  const end = at + shape.length;
  gain.gain.setValueAtTime(0.0001, at);
  gain.gain.exponentialRampToValueAtTime(shape.peak, at + 0.01);
  if (shape.held) gain.gain.setValueAtTime(shape.peak, end - 0.04);
  gain.gain.exponentialRampToValueAtTime(0.0001, end);
  gain.connect(out);
  return gain;
}

/** Short white-noise burst through a filter: snare hits, claps, cymbals. */
function noise(
  ac: Audio,
  out: Out,
  at: number,
  opts: { peak: number; decay: number; type: BiquadFilterType; hz: number }
) {
  const length = Math.ceil(ac.sampleRate * opts.decay);
  const buffer = ac.createBuffer(1, length, ac.sampleRate);
  const data = buffer.getChannelData(0);
  for (let i = 0; i < length; i++) data[i] = Math.random() * 2 - 1;
  const source = ac.createBufferSource();
  source.buffer = buffer;
  const filter = ac.createBiquadFilter();
  filter.type = opts.type;
  filter.frequency.value = opts.hz;
  source.connect(filter);
  filter.connect(
    envelope(ac, out, at, { peak: opts.peak, length: opts.decay })
  );
  source.start(at);
}

/** A tone that can glide from `hz` to `toHz`: toms and horn notes. */
function tone(
  ac: Audio,
  out: Out,
  at: number,
  opts: {
    type: OscillatorType;
    hz: number;
    toHz?: number;
    peak: number;
    length: number;
    held?: boolean;
  }
) {
  const osc = ac.createOscillator();
  osc.type = opts.type;
  osc.frequency.setValueAtTime(opts.hz, at);
  if (opts.toHz)
    osc.frequency.exponentialRampToValueAtTime(opts.toHz, at + opts.length);
  osc.connect(envelope(ac, out, at, opts));
  osc.start(at);
  osc.stop(at + opts.length + 0.05);
}

/** Times of the hits in a drum roll that speeds up from ~11 to ~25 hits a second. */
export function drumrollHits(seconds = 1.8): number[] {
  const hits: number[] = [];
  for (let t = 0; t < seconds; t += 0.09 - (0.05 * t) / seconds) hits.push(t);
  return hits;
}

/** Clap times for applause: a crowd that swells, holds, then thins out. */
export function applauseClaps(seconds = 2.4, random = Math.random): number[] {
  const claps: number[] = [];
  for (let t = 0; t < seconds; t += 0.012 + random() * 0.03) {
    const thinning =
      t > seconds * 0.6 ? (t - seconds * 0.6) / (seconds * 0.4) : 0;
    if (random() >= thinning) claps.push(t);
  }
  return claps;
}

const CRASH = { type: "highpass", hz: 6_000 } as const;

const VOICES: Record<Sound, (ac: Audio, out: Out, at: number) => void> = {
  applause: (ac, out, at) => {
    for (const t of applauseClaps()) {
      const hz = 1_200 + Math.random() * 1_500;
      noise(ac, out, at + t, { peak: 0.7, decay: 0.06, type: "bandpass", hz });
    }
  },
  airhorn: (ac, out, at) => {
    const blasts = [
      [0, 0.16],
      [0.22, 0.16],
      [0.44, 0.7],
    ];
    for (const [start, length] of blasts) {
      for (const hz of [349, 440, 523]) {
        tone(ac, out, at + start, {
          type: "sawtooth",
          hz,
          peak: 0.2,
          length,
          held: true,
        });
      }
    }
  },
  drumroll: (ac, out, at) => {
    const hits = drumrollHits();
    hits.forEach((t, i) => {
      const peak = 0.15 + (0.35 * i) / hits.length;
      noise(ac, out, at + t, {
        peak,
        decay: 0.08,
        type: "bandpass",
        hz: 2_500,
      });
    });
    noise(ac, out, at + 1.85, { peak: 0.6, decay: 1.2, ...CRASH });
  },
  rimshot: (ac, out, at) => {
    tone(ac, out, at, {
      type: "sine",
      hz: 220,
      toHz: 110,
      peak: 0.8,
      length: 0.18,
    });
    tone(ac, out, at + 0.2, {
      type: "sine",
      hz: 150,
      toHz: 75,
      peak: 0.8,
      length: 0.25,
    });
    noise(ac, out, at + 0.5, { peak: 0.5, decay: 0.9, ...CRASH });
  },
};

/** Plays `sound` now at `volume` (0..1). */
export function synthesize(ac: Audio, sound: Sound, volume: number): void {
  const master = ac.createGain();
  master.gain.value = Math.max(0, Math.min(1, volume));
  master.connect(ac.destination);
  VOICES[sound](ac, master, ac.currentTime + 0.02);
}

// The music between songs: a handful of grooves, each a key, a chord loop, a tempo
// and a drum, bass and keys pattern, plus the arrangement that decides which parts
// play in which bar. Pure data and functions, so the engine only has to schedule.

/** One chord: the bass root and the notes the keys play (MIDI numbers). */
export type Chord = { bass: number; notes: readonly number[] };

/** A note in a 16-step bar: the step, semitones above the root, length in steps. */
export type Hit = readonly [step: number, interval: number, length: number];

export type Groove = {
  name: string;
  bpm: number;
  /** 0 is straight; 0.2 delays every second 16th by a fifth of a step. */
  swing: number;
  chords: readonly Chord[];
  /** 16-character strings: "x" plays, anything else rests. */
  kick: string;
  clap: string;
  hat: string;
  /** Open hats ring longer. */
  openHat: string;
  bass: readonly Hit[];
  /** Chord stabs: [step, 0, length]. */
  keys: readonly Hit[];
  /** Steps of the lead arpeggio; each plays the next chord tone, an octave up. */
  lead: readonly number[];
};

const FOUR = "x...x...x...x...";
const BACKBEAT = "....x.......x...";
const OFFBEAT = "..x...x...x...x.";
const SIXTEENTHS = "x.x.x.x.x.x.x.x.";

export const GROOVES: readonly Groove[] = [
  {
    name: "Sunset disco",
    bpm: 118,
    swing: 0,
    chords: [
      { bass: 45, notes: [60, 64, 67, 71] },
      { bass: 41, notes: [60, 64, 65, 69] },
      { bass: 48, notes: [59, 62, 64, 67] },
      { bass: 43, notes: [59, 62, 65, 67] },
    ],
    kick: FOUR,
    clap: BACKBEAT,
    hat: SIXTEENTHS,
    openHat: OFFBEAT,
    bass: [0, 2, 4, 6, 8, 10, 12, 14].map(s => [s, s % 4 ? 12 : 0, 1] as const),
    keys: [
      [2, 0, 1],
      [6, 0, 2],
      [11, 0, 1],
      [14, 0, 2],
    ],
    lead: [0, 3, 6, 8, 11, 14],
  },
  {
    name: "Late-night lo-fi",
    bpm: 86,
    swing: 0.2,
    chords: [
      { bass: 38, notes: [61, 64, 66, 69] },
      { bass: 35, notes: [61, 62, 66, 69] },
      { bass: 40, notes: [62, 66, 67, 71] },
      { bass: 45, notes: [61, 66, 67, 71] },
    ],
    kick: "x......x..x.....",
    clap: BACKBEAT,
    hat: SIXTEENTHS,
    openHat: "..............x.",
    bass: [
      [0, 0, 6],
      [7, 0, 2],
      [10, 7, 4],
    ],
    keys: [
      [0, 0, 7],
      [10, 0, 5],
    ],
    lead: [2, 6, 9, 12],
  },
  {
    name: "City pop",
    bpm: 104,
    swing: 0,
    chords: [
      { bass: 41, notes: [64, 67, 69, 72] },
      { bass: 40, notes: [62, 64, 67, 71] },
      { bass: 45, notes: [60, 64, 67, 69] },
      { bass: 48, notes: [58, 62, 64, 67] },
    ],
    kick: "x.....x...x.....",
    clap: BACKBEAT,
    hat: SIXTEENTHS,
    openHat: "......x.......x.",
    bass: [
      [0, 0, 2],
      [3, 12, 1],
      [6, 0, 2],
      [8, 7, 2],
      [11, 0, 1],
      [14, 10, 2],
    ],
    keys: [
      [0, 0, 2],
      [3, 0, 2],
      [8, 0, 2],
      [11, 0, 2],
    ],
    lead: [0, 2, 4, 7, 10, 12],
  },
  {
    name: "Deep house",
    bpm: 122,
    swing: 0.06,
    chords: [
      { bass: 36, notes: [63, 67, 70, 74] },
      { bass: 44, notes: [60, 63, 67, 68] },
      { bass: 39, notes: [62, 65, 67, 70] },
      { bass: 46, notes: [60, 62, 65, 70] },
    ],
    kick: FOUR,
    clap: BACKBEAT,
    hat: SIXTEENTHS,
    openHat: OFFBEAT,
    bass: [
      [3, 0, 2],
      [7, 0, 1],
      [11, 0, 2],
      [14, 12, 1],
    ],
    keys: [
      [0, 0, 1],
      [3, 0, 1],
      [6, 0, 1],
      [10, 0, 1],
      [13, 0, 1],
    ],
    lead: [0, 3, 7, 10, 13],
  },
];

/** A new groove for this gap, never the same as the last one when there's a choice. */
export function pickGroove(
  previous: Groove | null,
  random: () => number = Math.random
): Groove {
  const choices = GROOVES.filter(g => g !== previous);
  return choices[Math.floor(random() * choices.length) % choices.length];
}

/** Seconds per 16th note. */
export const stepSec = (groove: Groove) => 60 / groove.bpm / 4;

/** When a step starts, relative to its bar: odd 16ths lean back by the swing. */
export function stepOffset(groove: Groove, step: number): number {
  const swing = step % 2 === 1 ? groove.swing : 0;
  return (step + swing) * stepSec(groove);
}

/** The chord for a bar: one chord a bar, round the loop. */
export function chordAt(groove: Groove, bar: number): Chord {
  return groove.chords[bar % groove.chords.length];
}

export const hits = (pattern: string, step: number) => pattern[step] === "x";

export type Layers = {
  kick: boolean;
  clap: boolean;
  hats: boolean;
  bass: boolean;
  keys: boolean;
  pad: boolean;
  lead: boolean;
  /** A snare roll over the bar's last beat, into the next phrase. */
  fill: boolean;
};

/**
 * Which parts play in a bar, counted from when the music started. It comes in
 * nearly whole (a gap is often only a few bars long) and builds from there: claps
 * from the second bar, a lead line on every other four-bar phrase, a fill at the
 * end of each phrase. `quiet` (the lobby, waiting for songs) drops the claps and
 * keeps the lead for every fourth phrase, so the room can talk over it.
 */
export function layersAt(bar: number, quiet = false): Layers {
  const phrase = Math.floor(bar / 4);
  const phraseEnd = bar % 4 === 3;
  return {
    kick: true,
    clap: bar > 0 && !quiet,
    hats: true,
    bass: true,
    keys: true,
    pad: true,
    lead: quiet ? phrase % 4 === 3 : phrase % 2 === 1,
    fill: phraseEnd && !quiet,
  };
}

/** The lead's note for its n-th hit in a bar: the chord tones in turn, an octave up. */
export function leadNote(chord: Chord, n: number, bar: number): number {
  const tones = chord.notes;
  const up = bar % 2 === 0 ? n : tones.length * 2 - n;
  return tones[Math.abs(up) % tones.length] + 12;
}

/** MIDI note to Hz. */
export const hz = (midi: number) => 440 * 2 ** ((midi - 69) / 12);

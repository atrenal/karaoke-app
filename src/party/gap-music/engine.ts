// Plays the music between songs. A look-ahead scheduler (a timer every 25 ms that
// books the next 120 ms of notes on the audio clock, so nothing drifts or stutters)
// walks the groove bar by bar. Everything goes through a DJ chain: the bus, a
// low-pass filter, a fader and a limiter. It comes in the way a DJ brings in a
// record, filter opening as the fader rises, and hands off by closing the filter
// under a riser that lands right on the next song's first second.
import {
  chordAt,
  hits,
  hz,
  layersAt,
  leadNote,
  pickGroove,
  stepOffset,
  stepSec,
  type Groove,
  type Layers,
} from "./arrangement.ts";
import * as v from "./voices.ts";

export type MusicAudio = v.Synth &
  Pick<
    AudioContext,
    | "destination"
    | "createConvolver"
    | "createDelay"
    | "createDynamicsCompressor"
  >;

/** Seconds of notes booked ahead of the audio clock. */
export const LOOKAHEAD_SEC = 0.12;
export const TICK_MS = 25;
/** The filter wide open, and fully closed (only the low end left). */
const OPEN_HZ = 16_000;
const CLOSED_HZ = 260;
export const FADE_IN_SEC = 1.6;
/** The longest hand-off: about two bars at a party tempo. */
export const MAX_HANDOFF_SEC = 3;

type Chain = {
  outs: v.Outs;
  /** For the riser, which skips the closing filter. */
  open: v.Outs;
  filter: BiquadFilterNode;
  fader: GainNode;
  /** The riser's own level, past the fader, so the fade-out doesn't swallow it. */
  bypass: GainNode;
  limiter: DynamicsCompressorNode;
  noise: AudioBuffer;
};

function impulse(ac: MusicAudio, seconds: number): AudioBuffer {
  const length = Math.floor(ac.sampleRate * seconds);
  const buffer = ac.createBuffer(2, length, ac.sampleRate);
  for (let c = 0; c < 2; c++) {
    const data = buffer.getChannelData(c);
    for (let i = 0; i < length; i++) {
      data[i] = (Math.random() * 2 - 1) * (1 - i / length) ** 3;
    }
  }
  return buffer;
}

function chain(ac: MusicAudio, delaySec: number): Chain {
  const limiter = ac.createDynamicsCompressor();
  limiter.threshold.value = -10;
  limiter.ratio.value = 12;
  limiter.attack.value = 0.005;
  limiter.release.value = 0.2;
  limiter.connect(ac.destination);
  const fader = ac.createGain();
  fader.gain.value = 0;
  fader.connect(limiter);
  const bypass = ac.createGain();
  bypass.connect(limiter);
  const filter = ac.createBiquadFilter();
  filter.type = "lowpass";
  filter.Q.value = 1.4;
  filter.frequency.value = CLOSED_HZ;
  filter.connect(fader);
  const dry = ac.createGain();
  dry.connect(filter);
  const reverb = ac.createConvolver();
  reverb.buffer = impulse(ac, 2.2);
  const reverbSend = ac.createGain();
  reverbSend.gain.value = 0.35;
  reverbSend.connect(reverb).connect(filter);
  const echo = ac.createDelay(2);
  echo.delayTime.value = delaySec;
  const feedback = ac.createGain();
  feedback.gain.value = 0.38;
  echo.connect(feedback).connect(echo);
  echo.connect(filter);
  const outs = { dry, reverb: reverbSend, echo };
  return {
    outs,
    open: { ...outs, dry: bypass },
    filter,
    fader,
    bypass,
    limiter,
    noise: v.noiseBuffer(ac),
  };
}

function drums(
  ac: MusicAudio,
  c: Chain,
  g: Groove,
  layers: Layers,
  step: number,
  t: number
) {
  if (layers.kick && hits(g.kick, step)) v.kick(ac, c.outs, t);
  const rolling = layers.fill && step >= 12;
  if (rolling) v.snare(ac, c.outs, c.noise, t, 0.4 + (step - 12) * 0.2);
  else if (layers.clap && hits(g.clap, step)) v.clap(ac, c.outs, c.noise, t);
  if (!layers.hats) return;
  const open = hits(g.openHat, step);
  if (open || hits(g.hat, step))
    v.hat(ac, c.outs, c.noise, t, open, step % 4 < 2 ? -0.3 : 0.3);
}

function melodic(
  ac: MusicAudio,
  c: Chain,
  g: Groove,
  layers: Layers,
  bar: number,
  step: number,
  t: number
) {
  const chord = chordAt(g, bar);
  const len = stepSec(g);
  if (layers.pad && step === 0)
    chord.notes.forEach(n => v.pad(ac, c.outs, hz(n - 12), t, len * 16));
  if (layers.bass) {
    g.bass
      .filter(h => h[0] === step)
      .forEach(([, interval, steps]) =>
        v.bass(ac, c.outs, hz(chord.bass + interval), t, len * steps * 0.9)
      );
  }
  if (layers.keys) {
    g.keys
      .filter(h => h[0] === step)
      .forEach(([, , steps]) =>
        chord.notes.forEach((n, i) =>
          v.epiano(ac, c.outs, hz(n), t + i * 0.004, len * steps)
        )
      );
  }
  const n = g.lead.indexOf(step);
  if (layers.lead && n >= 0)
    v.pluck(ac, c.outs, hz(leadNote(chord, n, bar)), t);
}

/** Glides a gain from where it is now to `to` over `seconds`. */
function fadeGain(ac: MusicAudio, p: AudioParam, to: number, seconds: number) {
  const now = ac.currentTime;
  p.cancelScheduledValues(now);
  p.setValueAtTime(p.value, now);
  p.linearRampToValueAtTime(to, now + seconds);
}

/** Fades a chain's music and its riser to silence, then disconnects it. */
function retire(ac: MusicAudio, old: Chain, fadeSec: number) {
  fadeGain(ac, old.fader.gain, 0, fadeSec);
  fadeGain(ac, old.bypass.gain, 0, fadeSec);
  setTimeout(() => old.limiter.disconnect(), fadeSec * 1000 + 100);
}

/** Books the hand-off: filter closing under a riser that peaks at `at`. Returns when it ends. */
function sweepOut(ac: MusicAudio, c: Chain, at: number, level: number) {
  const now = ac.currentTime;
  const length = Math.min(MAX_HANDOFF_SEC, Math.max(0.3, at - now));
  const from = Math.max(now, at - length);
  const end = from + length + 0.05;
  const f = c.filter.frequency;
  f.cancelScheduledValues(now);
  f.setValueAtTime(OPEN_HZ, from);
  f.exponentialRampToValueAtTime(CLOSED_HZ, from + length);
  const g = c.fader.gain;
  g.cancelScheduledValues(now);
  g.setValueAtTime(level, from + length * 0.6);
  g.linearRampToValueAtTime(0, end);
  c.bypass.gain.value = level;
  v.riser(ac, c.open, c.noise, from, length);
  return end;
}

/** Where the scheduler is: the bar, the 16th within it, and when that bar starts. */
type Position = { bar: number; step: number; barStart: number };

/** Books every step that starts before `horizon`, moving `pos` along. */
function bookUntil(
  ac: MusicAudio,
  c: Chain,
  g: Groove,
  pos: Position,
  horizon: number,
  quiet: boolean
) {
  for (let t = pos.barStart + stepOffset(g, pos.step); t < horizon; ) {
    const layers = layersAt(pos.bar, quiet);
    drums(ac, c, g, layers, pos.step, t);
    melodic(ac, c, g, layers, pos.bar, pos.step, t);
    pos.step = (pos.step + 1) % 16;
    if (pos.step === 0) {
      pos.bar += 1;
      pos.barStart += stepSec(g) * 16;
    }
    t = pos.barStart + stepOffset(g, pos.step);
  }
}

export type GapMusic = {
  /** A groove is playing and not on its way out (handing off or fading). */
  readonly playing: boolean;
  readonly groove: Groove | null;
  /** Fades in a new groove; does nothing while one plays. */
  start(level: number, quiet: boolean): void;
  /** Moves to a new level (room volume) and density, smoothly. */
  update(level: number, quiet: boolean): void;
  /** Closes the filter under a riser, landing at audio time `at`, then stops. */
  handOff(at: number): void;
  /** Fades out over `fadeSec` and stops. */
  stop(fadeSec?: number): void;
};

export function createGapMusic(ac: MusicAudio): GapMusic {
  let groove: Groove | null = null;
  let c: Chain | null = null;
  let timer: ReturnType<typeof setInterval> | null = null;
  let quiet = false;
  const pos: Position = { bar: 0, step: 0, barStart: 0 };
  let endAt = Infinity;
  let level = 0;

  /** Stops booking notes and fades this chain out, riser included, then unplugs it. */
  const halt = (fadeSec = 0.05) => {
    if (timer) clearInterval(timer);
    timer = null;
    endAt = Infinity;
    if (c) retire(ac, c, fadeSec);
    c = null;
  };

  /** A groove plays and isn't on its way out. */
  const live = () => c !== null && endAt === Infinity;

  const tick = () => {
    if (!c || !groove) return;
    if (ac.currentTime >= endAt) return halt();
    const horizon = Math.min(ac.currentTime + LOOKAHEAD_SEC, endAt);
    bookUntil(ac, c, groove, pos, horizon, quiet);
  };

  return {
    get playing() {
      return live();
    },
    get groove() {
      return groove;
    },
    start(to, isQuiet) {
      if (live()) return;
      // Still handing off or fading out: that chain goes, a fresh one comes in.
      halt();
      level = to;
      groove = pickGroove(groove);
      c = chain(ac, stepSec(groove) * 3);
      quiet = isQuiet;
      Object.assign(pos, { bar: 0, step: 0, barStart: ac.currentTime + 0.05 });
      endAt = Infinity;
      c.filter.frequency.setValueAtTime(CLOSED_HZ * 1.5, pos.barStart);
      c.filter.frequency.exponentialRampToValueAtTime(
        OPEN_HZ,
        pos.barStart + FADE_IN_SEC * 1.5
      );
      fadeGain(ac, c.fader.gain, level, FADE_IN_SEC);
      tick();
      timer = setInterval(tick, TICK_MS);
    },
    update(to, isQuiet) {
      quiet = isQuiet;
      level = to;
      if (live()) fadeGain(ac, c!.fader.gain, level, 0.3);
    },
    handOff(at) {
      if (live()) endAt = sweepOut(ac, c!, at, level);
    },
    stop(fadeSec = 0.4) {
      halt(fadeSec);
    },
  };
}

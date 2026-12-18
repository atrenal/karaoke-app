// The instruments of the music between songs, synthesised with the Web Audio API so
// nothing has to be downloaded: a soft kick, a clap, hats, a round bass, an electric
// piano (two-operator FM, the classic tine sound), a warm pad, a plucked lead and a
// riser for the hand-off to the next song. Each one builds its nodes for one note,
// starts them at `t` and lets them stop and be collected on their own.

/** The part of AudioContext the voices use, so tests can pass a fake. */
export type Synth = Pick<
  AudioContext,
  | "currentTime"
  | "sampleRate"
  | "createGain"
  | "createOscillator"
  | "createBufferSource"
  | "createBiquadFilter"
  | "createBuffer"
  | "createStereoPanner"
>;

/** Where a note goes: the dry bus, and the reverb and echo sends. */
export type Outs = { dry: AudioNode; reverb: AudioNode; echo: AudioNode };

/** A gain that rises to `peak` in `attack` s, then falls away over `decay` s. */
function envelope(
  ac: Synth,
  t: number,
  peak: number,
  attack: number,
  decay: number
): GainNode {
  const g = ac.createGain();
  g.gain.setValueAtTime(0.0001, t);
  g.gain.exponentialRampToValueAtTime(peak, t + attack);
  g.gain.exponentialRampToValueAtTime(0.0001, t + attack + decay);
  return g;
}

function osc(
  ac: Synth,
  type: OscillatorType,
  freq: number,
  t: number,
  end: number
) {
  const o = ac.createOscillator();
  o.type = type;
  o.frequency.setValueAtTime(freq, t);
  o.start(t);
  o.stop(end);
  return o;
}

/** One second of white noise, shared by every drum hit. */
export function noiseBuffer(ac: Synth): AudioBuffer {
  const buffer = ac.createBuffer(1, ac.sampleRate, ac.sampleRate);
  const data = buffer.getChannelData(0);
  for (let i = 0; i < data.length; i++) data[i] = Math.random() * 2 - 1;
  return buffer;
}

function noise(ac: Synth, buffer: AudioBuffer, t: number, length: number) {
  const src = ac.createBufferSource();
  src.buffer = buffer;
  src.start(t, Math.random() * 0.5);
  src.stop(t + length);
  return src;
}

function filter(ac: Synth, type: BiquadFilterType, freq: number, q = 0.7) {
  const f = ac.createBiquadFilter();
  f.type = type;
  f.frequency.value = freq;
  f.Q.value = q;
  return f;
}

export function kick(ac: Synth, out: Outs, t: number, level = 1) {
  const o = osc(ac, "sine", 150, t, t + 0.5);
  o.frequency.exponentialRampToValueAtTime(48, t + 0.11);
  o.connect(envelope(ac, t, 0.9 * level, 0.003, 0.42)).connect(out.dry);
}

export function clap(
  ac: Synth,
  out: Outs,
  buf: AudioBuffer,
  t: number,
  level = 1
) {
  const band = filter(ac, "bandpass", 1600, 1.2);
  const g = ac.createGain();
  g.gain.setValueAtTime(0.0001, t);
  // Three quick slaps and a short tail: what makes it a clap and not a click.
  [0, 0.011, 0.022].forEach(dt => {
    g.gain.setValueAtTime(0.5 * level, t + dt);
    g.gain.exponentialRampToValueAtTime(0.05, t + dt + 0.009);
  });
  g.gain.setValueAtTime(0.35 * level, t + 0.031);
  g.gain.exponentialRampToValueAtTime(0.0001, t + 0.2);
  noise(ac, buf, t, 0.22).connect(band).connect(g);
  g.connect(out.dry);
  g.connect(out.reverb);
}

export function hat(
  ac: Synth,
  out: Outs,
  buf: AudioBuffer,
  t: number,
  open: boolean,
  pan: number
) {
  const decay = open ? 0.22 : 0.04;
  const p = ac.createStereoPanner();
  p.pan.value = pan;
  noise(ac, buf, t, decay + 0.02)
    .connect(filter(ac, "highpass", open ? 6500 : 8000))
    .connect(envelope(ac, t, open ? 0.13 : 0.1, 0.002, decay))
    .connect(p)
    .connect(out.dry);
}

/** A snare roll hit: noise and a little body. */
export function snare(
  ac: Synth,
  out: Outs,
  buf: AudioBuffer,
  t: number,
  level: number
) {
  noise(ac, buf, t, 0.15)
    .connect(filter(ac, "bandpass", 2400, 0.9))
    .connect(envelope(ac, t, 0.35 * level, 0.002, 0.11))
    .connect(out.dry);
  osc(ac, "triangle", 190, t, t + 0.12)
    .connect(envelope(ac, t, 0.25 * level, 0.002, 0.08))
    .connect(out.dry);
}

export function bass(
  ac: Synth,
  out: Outs,
  freq: number,
  t: number,
  length: number
) {
  const lp = filter(ac, "lowpass", 900, 2);
  lp.frequency.setValueAtTime(1400, t);
  lp.frequency.exponentialRampToValueAtTime(380, t + 0.18);
  const amp = ac.createGain();
  amp.gain.setValueAtTime(0.0001, t);
  amp.gain.exponentialRampToValueAtTime(0.42, t + 0.008);
  amp.gain.setValueAtTime(0.42, t + Math.max(0.01, length - 0.04));
  amp.gain.exponentialRampToValueAtTime(0.0001, t + length + 0.05);
  const end = t + length + 0.1;
  osc(ac, "sawtooth", freq, t, end).connect(lp);
  osc(ac, "sine", freq / 2, t, end).connect(amp);
  lp.connect(amp).connect(out.dry);
}

/** Electric piano: a sine carrier, a sine modulator whose depth fades (the bark of the tine). */
export function epiano(
  ac: Synth,
  out: Outs,
  freq: number,
  t: number,
  length: number,
  level = 1
) {
  const end = t + length + 1.2;
  const mod = osc(ac, "sine", freq, t, end);
  const depth = ac.createGain();
  depth.gain.setValueAtTime(freq * 1.6, t);
  depth.gain.exponentialRampToValueAtTime(freq * 0.08, t + 0.5);
  const carrier = osc(ac, "sine", freq, t, end);
  mod.connect(depth).connect(carrier.frequency);
  const amp = ac.createGain();
  amp.gain.setValueAtTime(0.0001, t);
  amp.gain.exponentialRampToValueAtTime(0.09 * level, t + 0.006);
  amp.gain.exponentialRampToValueAtTime(
    0.05 * level,
    t + Math.min(length, 0.3)
  );
  amp.gain.setValueAtTime(0.05 * level, t + length);
  amp.gain.exponentialRampToValueAtTime(0.0001, end);
  carrier.connect(amp);
  amp.connect(out.dry);
  amp.connect(out.reverb);
}

/** Two detuned saws through a soft filter, slow in and slow out, under everything. */
export function pad(
  ac: Synth,
  out: Outs,
  freq: number,
  t: number,
  length: number
) {
  const lp = filter(ac, "lowpass", 1100, 0.5);
  const amp = ac.createGain();
  amp.gain.setValueAtTime(0.0001, t);
  amp.gain.linearRampToValueAtTime(0.022, t + length * 0.35);
  amp.gain.linearRampToValueAtTime(0.0001, t + length + 0.4);
  [-7, 7].forEach(cents => {
    const o = osc(ac, "sawtooth", freq, t, t + length + 0.5);
    o.detune.value = cents;
    o.connect(lp);
  });
  lp.connect(amp);
  amp.connect(out.dry);
  amp.connect(out.reverb);
}

/** A short plucked lead, mostly sent to the echo so it trails across the beat. */
export function pluck(ac: Synth, out: Outs, freq: number, t: number) {
  const lp = filter(ac, "lowpass", 3200, 1);
  lp.frequency.setValueAtTime(4000, t);
  lp.frequency.exponentialRampToValueAtTime(900, t + 0.25);
  const amp = envelope(ac, t, 0.07, 0.004, 0.32);
  osc(ac, "triangle", freq, t, t + 0.4)
    .connect(lp)
    .connect(amp);
  amp.connect(out.dry);
  amp.connect(out.echo);
}

/** Noise sweeping up into the next song: the DJ's whoosh. */
export function riser(
  ac: Synth,
  out: Outs,
  buf: AudioBuffer,
  t: number,
  length: number
) {
  const band = filter(ac, "bandpass", 400, 3);
  band.frequency.setValueAtTime(400, t);
  band.frequency.exponentialRampToValueAtTime(9000, t + length);
  const amp = ac.createGain();
  amp.gain.setValueAtTime(0.0001, t);
  amp.gain.exponentialRampToValueAtTime(0.16, t + length);
  amp.gain.linearRampToValueAtTime(0, t + length + 0.05);
  const src = ac.createBufferSource();
  src.buffer = buf;
  src.loop = true;
  src.start(t);
  src.stop(t + length + 0.1);
  src.connect(band).connect(amp);
  amp.connect(out.dry);
  amp.connect(out.reverb);
}

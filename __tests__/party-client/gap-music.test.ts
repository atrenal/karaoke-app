// The music between songs: the grooves, the arrangement and the scheduler.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  GROOVES,
  chordAt,
  hz,
  layersAt,
  leadNote,
  pickGroove,
  stepOffset,
  stepSec,
} from "@/party/gap-music/arrangement";
import {
  MAX_HANDOFF_SEC,
  TICK_MS,
  createGapMusic,
} from "@/party/gap-music/engine";
import { fakeMusicAudio } from "./fake-audio";

describe("arrangement", () => {
  it("never picks the same groove twice in a row", () => {
    for (const previous of GROOVES) {
      for (const r of [0, 0.4, 0.99]) {
        expect(pickGroove(previous, () => r)).not.toBe(previous);
      }
    }
    expect(GROOVES).toContain(pickGroove(null));
  });

  it("gives every groove four-bar loops and 16-step patterns", () => {
    for (const g of GROOVES) {
      expect(g.chords).toHaveLength(4);
      for (const p of [g.kick, g.clap, g.hat, g.openHat])
        expect(p).toHaveLength(16);
      for (const [step] of [...g.bass, ...g.keys])
        expect(step).toBeLessThan(16);
      expect(chordAt(g, 5)).toBe(g.chords[1]);
    }
  });

  it("swings the off 16ths only", () => {
    const lofi = GROOVES.find(g => g.swing > 0.1)!;
    const s = stepSec(lofi);
    expect(stepOffset(lofi, 2)).toBeCloseTo(2 * s);
    expect(stepOffset(lofi, 3)).toBeCloseTo((3 + lofi.swing) * s);
  });

  it("builds up over the phrase and stays sparse in the lobby", () => {
    expect(layersAt(0)).toMatchObject({
      kick: true,
      clap: false,
      lead: false,
      fill: false,
    });
    expect(layersAt(3)).toMatchObject({ clap: true, fill: true });
    expect(layersAt(4).lead).toBe(true);
    expect(layersAt(5, true)).toMatchObject({
      clap: false,
      lead: false,
      fill: false,
    });
    expect(layersAt(12, true).lead).toBe(true);
  });

  it("plays lead notes from the chord, an octave up", () => {
    const chord = GROOVES[0].chords[0];
    for (let n = 0; n < 6; n++) {
      for (const bar of [0, 1]) {
        expect(chord.notes.map(x => x + 12)).toContain(leadNote(chord, n, bar));
      }
    }
    expect(hz(69)).toBe(440);
    expect(hz(81)).toBe(880);
  });
});

describe("createGapMusic", () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  const run = (ac: ReturnType<typeof fakeMusicAudio>, seconds: number) => {
    for (let t = 0; t < seconds; t += TICK_MS / 1000) {
      ac.now += TICK_MS / 1000;
      vi.advanceTimersByTime(TICK_MS);
    }
  };

  it("schedules notes ahead of the clock while it plays", () => {
    const ac = fakeMusicAudio();
    const music = createGapMusic(ac);
    expect(music.playing).toBe(false);
    music.start(0.5, false);
    expect(music.playing).toBe(true);
    expect(music.groove).not.toBeNull();
    const first = ac.created.createOscillator ?? 0;
    run(ac, 4);
    expect(ac.created.createOscillator).toBeGreaterThan(first);
    expect(ac.created.createConvolver).toBe(1);
    music.start(0.5, false);
    expect(ac.created.createConvolver).toBe(1);
    music.update(0.2, true);
    run(ac, 1);
    expect(music.playing).toBe(true);
  });

  it("hands off with a riser and stops when the next song lands", () => {
    const ac = fakeMusicAudio();
    const music = createGapMusic(ac);
    music.start(0.5, false);
    run(ac, 2);
    const sources = ac.created.createBufferSource ?? 0;
    music.handOff(ac.now + 10);
    expect(ac.created.createBufferSource).toBe(sources + 1);
    music.handOff(ac.now + 10);
    expect(ac.created.createBufferSource).toBe(sources + 1);
    expect(music.playing).toBe(false);
    // The groove keeps going under the sweep until the song lands...
    const before = ac.created.createOscillator;
    run(ac, 9.5);
    expect(ac.created.createOscillator).toBeGreaterThan(before);
    // ...and then nothing more is booked.
    run(ac, 1);
    const after = ac.created.createOscillator;
    run(ac, 1);
    expect(ac.created.createOscillator).toBe(after);
    expect(MAX_HANDOFF_SEC).toBeLessThan(10);
  });

  it("silences the riser too when stopped mid hand-off", () => {
    const ac = fakeMusicAudio();
    const music = createGapMusic(ac);
    music.start(0.5, false);
    run(ac, 2);
    music.handOff(ac.now + 3);
    run(ac, 1);
    ac.calls.length = 0;
    const end = ac.now + 0.4;
    music.stop(0.4);
    expect(music.playing).toBe(false);
    const toSilence = ac.calls.filter(
      ([name, args]) =>
        name === "linearRampToValueAtTime" && args[0] === 0 && args[1] === end
    );
    // The music's fader and the riser's own gain.
    expect(toSilence).toHaveLength(2);
  });

  it("starts afresh during a fade, and an old fade never stops the new groove", () => {
    const ac = fakeMusicAudio();
    const music = createGapMusic(ac);
    music.start(0.5, false);
    music.stop(0.6);
    music.start(0.5, false);
    expect(ac.created.createConvolver).toBe(2);
    run(ac, 3);
    expect(music.playing).toBe(true);
    music.handOff(ac.now + 2);
    expect(music.playing).toBe(false);
    music.start(0.5, false);
    expect(ac.created.createConvolver).toBe(3);
    run(ac, 4);
    expect(music.playing).toBe(true);
  });

  it("fades out on stop, then starts a different groove", () => {
    const ac = fakeMusicAudio();
    const music = createGapMusic(ac);
    music.stop();
    music.start(0.5, false);
    const first = music.groove;
    music.stop(0.4);
    run(ac, 1);
    expect(music.playing).toBe(false);
    music.handOff(ac.now + 1);
    music.start(0.5, true);
    expect(music.groove).not.toBe(first);
    expect(music.playing).toBe(true);
  });
});

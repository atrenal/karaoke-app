import { readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { act, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { SOUNDS, type RoomSnapshot } from "@karaoke/shared";
import { AdminApp } from "@/components/admin/AdminApp";
import { PhoneApp } from "@/components/phone/PhoneApp";
import { SOUND_REST_MS } from "@/components/phone/SoundboardPad";
import { SOUND_CHIP_MS } from "@/components/tv/SoundboardPlayer";
import { TvApp } from "@/components/tv/TvApp";
import {
  MASTER_HEADROOM,
  STALE_SOUND_MS,
  createSamplePlayer,
  soundUrl,
  type Audio,
} from "@/party/soundboard-samples";
import { BOB, snapshot } from "./fixtures";
import {
  fakeConnection,
  resetParty,
  setParty,
  type FakeConnection,
} from "./mockParty";

vi.mock("@/party/PartyProvider", () => import("./mockParty"));

/** Just enough of AudioContext to see which sounds are decoded and started. */
function fakeAudio(state: AudioContextState = "running") {
  const node = () => ({ connect: vi.fn() });
  const counts = { started: 0, decoded: 0, limiters: 0 };
  const gains: number[] = [];
  const ac = {
    state,
    currentTime: 0,
    destination: node(),
    createGain: () => {
      const gain = { ...node(), gain: { value: 1 } };
      queueMicrotask(() => gains.push(gain.gain.value));
      return gain;
    },
    createDynamicsCompressor: () => {
      counts.limiters++;
      const param = () => ({ value: 0 });
      return {
        ...node(),
        threshold: param(),
        knee: param(),
        ratio: param(),
        attack: param(),
        release: param(),
      };
    },
    createBufferSource: () => ({
      ...node(),
      buffer: null,
      start: vi.fn(() => void counts.started++),
    }),
    decodeAudioData: vi.fn(async (bytes: ArrayBuffer) => {
      counts.decoded++;
      return { bytes } as unknown as AudioBuffer;
    }),
    resume: vi.fn(async () => {}),
    close: vi.fn(async () => {}),
  };
  return { ac, counts, gains };
}

/** fetch for the sound files: every URL answers with a few bytes. */
function stubSoundFiles() {
  const fetch = vi.fn(async (url: string) => ({
    ok: true,
    url,
    arrayBuffer: async () => new ArrayBuffer(8),
  }));
  vi.stubGlobal("fetch", fetch);
  return fetch;
}

/** Lets the sound files' fetch and decode promises settle. */
const settle = () => act(async () => {});

let connection: FakeConnection;
beforeEach(() => {
  resetParty();
  connection = fakeConnection();
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

const on = (over: Parameters<typeof snapshot>[0] = {}): RoomSnapshot =>
  snapshot({ ...over, rules: { soundboard: true, ...over.rules } });
const sound = (seq: number, name = "airhorn") => ({
  seq,
  sound: name,
  guestId: BOB.id,
});

describe("phone soundboard", () => {
  const phone = { guestId: BOB.id, screen: "phone" as const, tvRole: null };

  it("is hidden until the host turns it on", () => {
    setParty(
      { status: "joined", snapshot: snapshot({ you: phone }) },
      connection
    );
    const { rerender } = render(<PhoneApp />);
    expect(screen.queryByTestId("soundboard")).toBeNull();
    setParty({ snapshot: on({ you: phone }) });
    rerender(<PhoneApp />);
    expect(screen.getAllByTestId("sound-button")).toHaveLength(SOUNDS.length);
  });

  it("plays a sound, then rests the buttons for a moment", () => {
    vi.useFakeTimers();
    setParty({ status: "joined", snapshot: on({ you: phone }) }, connection);
    render(<PhoneApp />);
    const buttons = screen.getAllByTestId("sound-button");
    fireEvent.click(screen.getByRole("button", { name: /Air horn/ }));
    expect(connection.playSound).toHaveBeenCalledWith("airhorn");
    for (const b of buttons) expect(b).toBeDisabled();
    act(() => vi.advanceTimersByTime(SOUND_REST_MS));
    for (const b of buttons) expect(b).toBeEnabled();
  });
});

describe("host soundboard switch", () => {
  it("turns the soundboard on from the admin page", () => {
    const host = {
      you: { screen: "admin" as const, isHost: true, tvRole: null },
    };
    setParty({ status: "joined", snapshot: snapshot(host) }, connection);
    render(<AdminApp />);
    fireEvent.click(screen.getByTestId("admin-tab-status"));
    const toggle = screen.getByTestId("soundboard-toggle");
    expect(toggle).not.toBeChecked();
    fireEvent.click(toggle);
    expect(connection.act).toHaveBeenCalledWith("set-soundboard", {
      enabled: true,
    });
  });
});

describe("TV soundboard", () => {
  function tv(snap: RoomSnapshot, state: AudioContextState = "running") {
    const { ac, counts } = fakeAudio(state);
    const AudioContext = vi.fn(function () {
      return ac;
    });
    vi.stubGlobal("AudioContext", AudioContext);
    const fetch = stubSoundFiles();
    setParty({ status: "joined", snapshot: snap }, connection);
    render(<TvApp />);
    return { AudioContext, counts, ac, fetch };
  }

  it("plays the recording on the main TV and says who played what", async () => {
    vi.useFakeTimers();
    const { AudioContext, counts, fetch } = tv(on());
    act(() => connection.sounds.receive(sound(1)));
    expect(screen.getByTestId("tv-sound-chip")).toHaveTextContent(
      `Air horn · ${BOB.name}`
    );
    await settle();
    expect(AudioContext).toHaveBeenCalledTimes(1);
    expect(fetch).toHaveBeenCalledWith("/sounds/airhorn.mp3");
    const files = fetch.mock.calls.filter(([url]) =>
      url.startsWith("/sounds/")
    );
    expect(files).toHaveLength(SOUNDS.length);
    expect(counts.started).toBe(1);
    act(() => vi.advanceTimersByTime(SOUND_CHIP_MS));
    expect(screen.queryByTestId("tv-sound-chip")).toBeNull();
  });

  it("drops sounds until someone has woken the TV's audio", async () => {
    const { ac, counts } = tv(on(), "suspended");
    act(() => connection.sounds.receive(sound(1)));
    await settle();
    expect(screen.getByTestId("tv-sound-chip")).toBeInTheDocument();
    expect(ac.resume).toHaveBeenCalled();
    expect(counts.started).toBe(0);
    ac.state = "running";
    fireEvent.keyDown(window, { key: "a" });
    act(() => connection.sounds.receive(sound(2, "rimshot")));
    await settle();
    expect(counts.started).toBe(1);
  });

  it("stays silent while muted or on a mirror TV, and ignores it when off", () => {
    const muted = tv(on({ phase: { muted: true } }));
    act(() => connection.sounds.receive(sound(1)));
    expect(screen.getByTestId("tv-sound-chip")).toBeInTheDocument();
    expect(muted.AudioContext).not.toHaveBeenCalled();
    act(() => setParty({ snapshot: on({ you: { tvRole: "mirror" } }) }));
    act(() => connection.sounds.receive(sound(2)));
    expect(muted.AudioContext).not.toHaveBeenCalled();
    act(() => setParty({ snapshot: snapshot() }));
    act(() => connection.sounds.receive(sound(3, "rimshot")));
    expect(screen.getByTestId("tv-sound-chip")).toHaveTextContent("Air horn");
  });
});

describe("soundboard files", () => {
  const dir = join(process.cwd(), "public", "sounds");

  it("ships a file and a credit for every sound", () => {
    const credits = readFileSync(join(dir, "CREDITS.md"), "utf8");
    for (const s of SOUNDS) {
      const file = soundUrl(s).replace("/sounds/", "");
      expect(statSync(join(dir, file)).size).toBeGreaterThan(1_000);
      expect(credits).toContain(`\`${file}\``);
    }
  });
});

describe("soundboard sample player", () => {
  it("has a file for every sound and decodes each one once", async () => {
    const { ac, counts, gains } = fakeAudio();
    const load = vi.fn(async () => new ArrayBuffer(8));
    const player = createSamplePlayer(ac as unknown as Audio, load);
    player.preload(SOUNDS);
    for (const s of SOUNDS) expect(load).toHaveBeenCalledWith(soundUrl(s));
    expect(await player.play("cheer", 2)).toBe(true);
    expect(await player.play("cheer", -1)).toBe(true);
    expect(load).toHaveBeenCalledTimes(SOUNDS.length);
    expect(counts.decoded).toBe(SOUNDS.length);
    expect(counts.started).toBe(2);
    await Promise.resolve();
    expect(gains).toEqual([MASTER_HEADROOM, 1, 0]);
    expect(counts.limiters).toBe(1);
  });

  it("drops a sound that is not ready soon after the tap instead of playing it late", async () => {
    vi.useFakeTimers();
    const { ac, counts } = fakeAudio();
    let arrive: (bytes: ArrayBuffer) => void = () => {};
    const load = vi.fn(
      () => new Promise<ArrayBuffer>(resolve => (arrive = resolve))
    );
    const player = createSamplePlayer(ac as unknown as Audio, load);
    const late = player.play("airhorn", 1);
    await vi.advanceTimersByTimeAsync(STALE_SOUND_MS);
    expect(await late).toBe(false);
    arrive(new ArrayBuffer(8));
    await vi.advanceTimersByTimeAsync(0);
    expect(counts.started).toBe(0);
    expect(await player.play("airhorn", 1)).toBe(true);
    expect(counts.started).toBe(1);
  });

  it("skips a sound whose file fails to load, and tries again next time", async () => {
    const { ac, counts } = fakeAudio();
    const load = vi
      .fn<(url: string) => Promise<ArrayBuffer>>()
      .mockRejectedValueOnce(new Error("offline"))
      .mockResolvedValue(new ArrayBuffer(8));
    const player = createSamplePlayer(ac as unknown as Audio, load);
    expect(await player.play("tada", 0.5)).toBe(false);
    expect(counts.started).toBe(0);
    expect(await player.play("tada", 0.5)).toBe(true);
    expect(counts.started).toBe(1);
  });

  it("fetches the file itself by default and treats an HTTP error as a failure", async () => {
    const fetch = vi.fn(async () => ({ ok: false, status: 404 }));
    vi.stubGlobal("fetch", fetch);
    const { ac } = fakeAudio();
    const player = createSamplePlayer(ac as unknown as Audio);
    expect(await player.play("laugh", 1)).toBe(false);
    expect(fetch).toHaveBeenCalledWith("/sounds/laugh.mp3");
  });
});

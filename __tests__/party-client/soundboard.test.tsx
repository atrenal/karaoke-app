import { act, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { SOUNDS, type RoomSnapshot } from "@karaoke/shared";
import { AdminApp } from "@/components/admin/AdminApp";
import { PhoneApp } from "@/components/phone/PhoneApp";
import { SOUND_REST_MS } from "@/components/phone/SoundboardPad";
import { SOUND_CHIP_MS } from "@/components/tv/SoundboardPlayer";
import { TvApp } from "@/components/tv/TvApp";
import {
  applauseClaps,
  drumrollHits,
  synthesize,
  type Audio,
} from "@/party/soundboard-synth";
import { BOB, snapshot } from "./fixtures";
import {
  fakeConnection,
  resetParty,
  setParty,
  type FakeConnection,
} from "./mockParty";

vi.mock("@/party/PartyProvider", () => import("./mockParty"));

/** Just enough of AudioContext to count what the synth builds and starts. */
function fakeAudio(state: AudioContextState = "running") {
  const param = () => ({
    value: 0,
    setValueAtTime: vi.fn(),
    exponentialRampToValueAtTime: vi.fn(),
  });
  const node = () => ({ connect: vi.fn(), start: vi.fn(), stop: vi.fn() });
  const counts = { started: 0 };
  const startable = <T extends object>(n: T) => ({
    ...n,
    start: vi.fn(() => void counts.started++),
    stop: vi.fn(),
  });
  const ac = {
    state,
    currentTime: 0,
    sampleRate: 8_000,
    destination: node(),
    createBuffer: (_c: number, length: number) => {
      const data = new Float32Array(length);
      return { getChannelData: () => data };
    },
    createBufferSource: () => startable({ ...node(), buffer: null }),
    createGain: () => ({ ...node(), gain: param() }),
    createOscillator: () =>
      startable({ ...node(), type: "sine", frequency: param() }),
    createBiquadFilter: () => ({
      ...node(),
      type: "lowpass",
      frequency: param(),
    }),
    resume: vi.fn(async () => {}),
    close: vi.fn(async () => {}),
  };
  return { ac, counts };
}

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
    setParty({ status: "joined", snapshot: snap }, connection);
    render(<TvApp />);
    return { AudioContext, counts, ac };
  }

  it("plays on the main TV and says who played what", () => {
    vi.useFakeTimers();
    const { AudioContext, counts } = tv(on());
    act(() => connection.sounds.receive(sound(1)));
    expect(screen.getByTestId("tv-sound-chip")).toHaveTextContent(
      `Air horn · ${BOB.name}`
    );
    expect(AudioContext).toHaveBeenCalledTimes(1);
    expect(counts.started).toBe(9);
    act(() => vi.advanceTimersByTime(SOUND_CHIP_MS));
    expect(screen.queryByTestId("tv-sound-chip")).toBeNull();
  });

  it("drops sounds until someone has woken the TV's audio", () => {
    const { ac, counts } = tv(on(), "suspended");
    act(() => connection.sounds.receive(sound(1)));
    expect(screen.getByTestId("tv-sound-chip")).toBeInTheDocument();
    expect(ac.resume).toHaveBeenCalled();
    expect(counts.started).toBe(0);
    ac.state = "running";
    fireEvent.keyDown(window, { key: "a" });
    act(() => connection.sounds.receive(sound(2, "rimshot")));
    expect(counts.started).toBe(3);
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

describe("soundboard synth", () => {
  it("builds every sound from oscillators and noise", () => {
    for (const s of SOUNDS) {
      const { ac, counts } = fakeAudio();
      synthesize(ac as unknown as Audio, s, 0.5);
      expect(counts.started).toBeGreaterThan(2);
    }
  });

  it("speeds the drum roll up and thins the applause out", () => {
    const hits = drumrollHits(1.8);
    const gaps = hits.slice(1).map((t, i) => t - hits[i]);
    expect(gaps[0]).toBeGreaterThan(gaps[gaps.length - 1]);
    expect(hits[hits.length - 1]).toBeLessThan(1.8);
    const claps = applauseClaps(2, () => 0.5);
    const early = claps.filter(t => t < 1).length;
    const late = claps.filter(t => t >= 1).length;
    expect(early).toBeGreaterThan(late);
  });
});

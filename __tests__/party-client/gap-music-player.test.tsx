// The TV's DJ between songs: when it plays, and its switch in the host panel.
import { act, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { RoomSnapshot } from "@karaoke/shared";
import {
  GapMusicPlayer,
  LOBBY_MUSIC_MS,
  gapMusicMode,
} from "@/components/tv/GapMusic";
import { TvHostPanel } from "@/components/tv/TvHostPanel";
import { GAP_MUSIC_KEY } from "@/party/gap-music/setting";
import { NOW, item, onStage, snapshot } from "./fixtures";
import { fakeMusicAudio, type FakeMusicAudio } from "./fake-audio";
import { fakeConnection } from "./mockParty";

const current = item(1, undefined, "on-stage");
const lastScore = {
  queueItemId: current.id,
  guestId: current.guestId,
  title: "Song 1",
  rating: { grade: "B+" as const, score: 84, message: "Nice one" },
};
const inPhase = (phase: "score" | "bumper", over = {}) =>
  snapshot({
    currentItem: current,
    lastScore,
    phase: {
      phase,
      startedAt: NOW,
      endsAt: NOW + 5000,
      currentItemId: current.id,
      ...over,
    },
  });

describe("gapMusicMode", () => {
  it("fills the score, the bumper and a video fetch on the main TV", () => {
    expect(gapMusicMode(inPhase("score"), true)).toBe("gap");
    expect(gapMusicMode(inPhase("bumper"), true)).toBe("gap");
    const fetching = {
      ...onStage(1),
      download: { videoId: "abcdefghijk", status: "fetching", url: null },
    } as RoomSnapshot;
    expect(gapMusicMode(fetching, true)).toBe("gap");
    expect(gapMusicMode(onStage(1), true)).toBe("off");
  });

  it("plays softly in the lobby after a song, for a while", () => {
    expect(gapMusicMode(snapshot(), true)).toBe("off");
    expect(gapMusicMode(snapshot({ lastScore }), true)).toBe("lobby");
    const lobby = snapshot({ lastScore, phase: { startedAt: NOW } });
    expect(gapMusicMode(lobby, true, NOW + LOBBY_MUSIC_MS - 1)).toBe("lobby");
    expect(gapMusicMode(lobby, true, NOW + LOBBY_MUSIC_MS)).toBe("off");
    expect(
      gapMusicMode(snapshot({ lastScore, phase: { phase: "stopped" } }), true)
    ).toBe("off");
  });

  it("stays off when turned off, muted, or on a mirror TV", () => {
    expect(gapMusicMode(inPhase("score"), false)).toBe("off");
    expect(gapMusicMode(inPhase("score", { muted: true }), true)).toBe("off");
    const mirror = {
      ...inPhase("score"),
      you: { ...inPhase("score").you, tvRole: "mirror" as const },
    };
    expect(gapMusicMode(mirror, true)).toBe("off");
  });
});

describe("GapMusicPlayer", () => {
  let ac: FakeMusicAudio;
  let Context: ReturnType<typeof vi.fn>;
  beforeEach(() => {
    window.localStorage.clear();
    ac = fakeMusicAudio("suspended");
    Context = vi.fn(function () {
      return ac;
    });
    vi.stubGlobal("AudioContext", Context);
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.stubGlobal("fetch", vi.fn());
  });

  it("waits for the TV to unlock sound, plays through the gap, and hands off", async () => {
    const view = render(
      <GapMusicPlayer snapshot={inPhase("score")} serverNow={NOW} />
    );
    expect(Context).toHaveBeenCalledTimes(1);
    expect(ac.created.createConvolver).toBeUndefined();
    await act(async () => {
      fireEvent.keyDown(window, { key: "a" });
      ac.onstatechange?.();
    });
    expect(ac.created.createConvolver).toBe(1);
    const sources = ac.created.createBufferSource ?? 0;
    view.rerender(
      <GapMusicPlayer snapshot={inPhase("bumper")} serverNow={NOW} />
    );
    // The riser: one looping noise source booked for the hand-off.
    expect(ac.created.createBufferSource).toBe(sources + 1);
    view.rerender(<GapMusicPlayer snapshot={onStage(1)} serverNow={NOW} />);
    view.unmount();
    expect(ac.close).toHaveBeenCalled();
  });

  it("makes no sound when turned off on this TV", () => {
    window.localStorage.setItem(GAP_MUSIC_KEY, "off");
    render(<GapMusicPlayer snapshot={inPhase("score")} serverNow={NOW} />);
    expect(Context).not.toHaveBeenCalled();
  });
});

describe("Music between songs switch", () => {
  beforeEach(() => {
    window.localStorage.clear();
    vi.stubGlobal(
      "fetch",
      vi.fn(() => new Promise(() => {}))
    );
  });
  afterEach(() => vi.stubGlobal("fetch", vi.fn()));

  it("turns this TV's music off and on", () => {
    const snap = {
      ...snapshot(),
      you: {
        guestId: null,
        screen: "tv" as const,
        isHost: true,
        tvRole: "main" as const,
      },
    };
    render(
      <TvHostPanel
        connection={fakeConnection() as never}
        snapshot={snap}
        serverNow={NOW}
        onClose={() => {}}
      />
    );
    const toggle = screen.getByTestId("gap-music-toggle");
    expect(toggle).toBeChecked();
    fireEvent.click(toggle);
    expect(toggle).not.toBeChecked();
    expect(window.localStorage.getItem(GAP_MUSIC_KEY)).toBe("off");
    fireEvent.click(toggle);
    expect(toggle).toBeChecked();
  });
});

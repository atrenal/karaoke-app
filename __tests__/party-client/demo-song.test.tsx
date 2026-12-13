import { act, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { RoomSnapshot } from "@karaoke/shared";
import { PhoneApp } from "@/components/phone/PhoneApp";
import { DemoAudio } from "@/components/tv/DemoAudio";
import { TvApp } from "@/components/tv/TvApp";
import {
  DEMO_AUDIO_URL,
  DEMO_LYRICS,
  DEMO_SOURCE_ID,
  demoLineIndexAt,
  isDemoTrack,
} from "@/party/demoSong";
import { MOCK_TRACKS } from "../../packages/server/src/catalog/mock.ts";
import { ALICE, NOW, item, onStage, snapshot, track } from "./fixtures";
import {
  fakeConnection,
  resetParty,
  setParty,
  type FakeConnection,
} from "./mockParty";

vi.mock("@/party/PartyProvider", () => import("./mockParty"));

const DEMO = track(9, {
  id: `mock:${DEMO_SOURCE_ID}`,
  sourceId: DEMO_SOURCE_ID,
  title: "Demo Song",
  artist: "Karaoke Party",
  durationSec: 40,
});

/** The demo song on stage at `positionSec`. */
function demoOnStage(positionSec: number, over = {}): RoomSnapshot {
  const snap = onStage(1, { positionSec }, over);
  snap.currentItem!.track = DEMO;
  return snap;
}

// jsdom has no media playback: track calls on the prototype instead.
let play: ReturnType<typeof vi.fn>;
let pause: ReturnType<typeof vi.fn>;
let paused: boolean;
let connection: FakeConnection;

beforeEach(() => {
  resetParty();
  localStorage.clear();
  connection = fakeConnection();
  paused = true;
  play = vi.fn(async () => {
    paused = false;
  });
  pause = vi.fn(() => {
    paused = true;
  });
  vi.spyOn(HTMLMediaElement.prototype, "play").mockImplementation(play);
  vi.spyOn(HTMLMediaElement.prototype, "pause").mockImplementation(pause);
  vi.spyOn(HTMLMediaElement.prototype, "paused", "get").mockImplementation(
    () => paused
  );
});

afterEach(() => vi.restoreAllMocks());

describe("demo song data", () => {
  it("matches the server's mock catalog", () => {
    const served = MOCK_TRACKS.find(isDemoTrack);
    expect(served).toMatchObject({
      sourceId: DEMO_SOURCE_ID,
      title: "Demo Song",
      kind: "audio",
      hasLyrics: true,
    });
    expect(MOCK_TRACKS[0]).toBe(served);
    expect(DEMO_LYRICS.at(-1)!.at).toBeLessThan(served!.durationSec);
    expect(isDemoTrack(track(1))).toBe(false);
  });

  it("picks the last line that has started", () => {
    expect(demoLineIndexAt(0)).toBe(0);
    expect(demoLineIndexAt(3.9)).toBe(0);
    expect(demoLineIndexAt(4)).toBe(1);
    expect(demoLineIndexAt(21)).toBe(5);
    expect(demoLineIndexAt(99)).toBe(DEMO_LYRICS.length - 1);
  });
});

describe("demo song on the TV", () => {
  const showTv = (snap: RoomSnapshot) => {
    setParty({ status: "joined", snapshot: snap }, connection);
    return render(<TvApp />);
  };

  it("shows the timed lyric and plays the music on the main TV", () => {
    showTv(demoOnStage(9));
    expect(screen.getByTestId("current-lyric")).toHaveTextContent(
      DEMO_LYRICS[2].text
    );
    const audio = screen.getByTestId("demo-audio") as HTMLAudioElement;
    expect(audio.getAttribute("src")).toBe(DEMO_AUDIO_URL);
    expect(play).toHaveBeenCalled();
  });

  it("stays silent on a mirror and for other songs", () => {
    const { unmount } = showTv(demoOnStage(9, { you: { tvRole: "mirror" } }));
    expect(screen.queryByTestId("demo-audio")).toBeNull();
    unmount();
    showTv(onStage(1));
    expect(screen.queryByTestId("demo-audio")).toBeNull();
  });
});

describe("DemoAudio", () => {
  const clock = (positionSec: number, rate: 0 | 1 = 1) => ({
    anchorServerMs: NOW,
    anchorPositionSec: positionSec,
    rate,
  });
  const props = (over = {}) => ({
    clock: clock(10),
    serverNow: NOW,
    durationSec: 40,
    volume: 0.5,
    muted: false,
    ...over,
  });
  const audio = () => screen.getByTestId("demo-audio") as HTMLAudioElement;

  it("follows the clock: seeks, sets the volume, plays and pauses", () => {
    const { rerender } = render(<DemoAudio {...props()} />);
    expect(audio().currentTime).toBe(10);
    expect(audio().volume).toBe(0.5);
    expect(play).toHaveBeenCalledTimes(1);

    // Small drift is left alone; a seek re-positions.
    audio().currentTime = 10.3;
    rerender(<DemoAudio {...props({ muted: true })} />);
    expect(audio().currentTime).toBe(10.3);
    expect(audio().volume).toBe(0);
    rerender(<DemoAudio {...props({ clock: clock(25) })} />);
    expect(audio().currentTime).toBe(25);

    rerender(<DemoAudio {...props({ clock: clock(25, 0) })} />);
    expect(pause).toHaveBeenCalled();
    expect(play).toHaveBeenCalledTimes(1);
  });

  it("pauses at the end and when the song leaves the stage", () => {
    const { rerender, unmount } = render(<DemoAudio {...props()} />);
    rerender(<DemoAudio {...props({ clock: clock(40) })} />);
    expect(pause).toHaveBeenCalledTimes(1);
    unmount();
    expect(pause).toHaveBeenCalledTimes(2);
  });

  it("offers a button when the browser blocks autoplay", async () => {
    play.mockRejectedValueOnce(new Error("NotAllowedError"));
    render(<DemoAudio {...props()} />);
    const button = await screen.findByTestId("demo-audio-unblock");
    await act(async () => fireEvent.click(button));
    expect(screen.queryByTestId("demo-audio-unblock")).toBeNull();
    expect(paused).toBe(false);
  });
});

describe("demo song on the phone", () => {
  beforeEach(() => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string) => {
        const q = new URL(url, "http://x").searchParams.get("q") ?? "";
        return Response.json({ query: q, tracks: q ? [track(1)] : [DEMO] });
      })
    );
  });

  it("queues the demo song in one tap, and hides the card while searching", async () => {
    setParty(
      {
        status: "joined",
        snapshot: snapshot({
          you: { guestId: ALICE.id, screen: "phone", tvRole: null },
          queue: {
            scope: "guest",
            upcoming: [],
            mine: [],
            later: [],
            total: 0,
          },
        }),
      },
      connection
    );
    connection.replies["add-song"] = {
      ok: true,
      data: { queueItem: item(1), position: 1, etaAt: NOW },
    };
    render(<PhoneApp />);
    fireEvent.click(await screen.findByTestId("demo-song-button"));
    expect(await screen.findByTestId("confirmation-dialog")).toHaveTextContent(
      "Demo Song"
    );
    expect(connection.act).toHaveBeenCalledWith("add-song", {
      trackId: DEMO.id,
    });
    fireEvent.change(screen.getByTestId("search-input"), {
      target: { value: "song" },
    });
    await screen.findByTestId("search-results");
    expect(screen.queryByTestId("demo-song-button")).toBeNull();
  });
});

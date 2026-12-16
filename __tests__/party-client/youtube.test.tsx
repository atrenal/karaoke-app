import { act, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { PlaybackReport, RoomSnapshot, Track } from "@karaoke/shared";
import { YouTubeSearch } from "@/components/phone/YouTubeSearch";
import { TvApp } from "@/components/tv/TvApp";
import {
  LOAD_TIMEOUT_MS,
  REPORT_EVERY_MS,
  STALL_LIMIT_MS,
  YouTubeLayer,
} from "@/components/tv/YouTubeLayer";
import { TrackRow } from "@/components/phone/TrackRow";
import { forgetYouTubeSearchEnabled, searchYouTube } from "@/party/catalog";
import {
  API_LOAD_TIMEOUT_MS,
  YT_STATE,
  followClock,
  loadYouTubeApi,
  playerErrorMessage,
  type PlayerOptions,
  type YouTubeApi,
  type YouTubePlayer,
} from "@/party/youtube";
import { YOUTUBE_ESTIMATED_SEC } from "@karaoke/shared";
import { NOW, onStage, track } from "./fixtures";
import { fakeConnection, resetParty, setParty } from "./mockParty";

vi.mock("@/party/PartyProvider", () => import("./mockParty"));

const YT: Track = track(7, {
  id: "youtube:dQw4w9WgXcQ",
  source: "youtube",
  sourceId: "dQw4w9WgXcQ",
  kind: "video",
  hasLyrics: false,
  durationSec: 610,
});

function fakePlayer(state: number = YT_STATE.cued, at = 0) {
  const p = {
    state,
    at,
    muted: true,
    volume: 100,
    getCurrentTime: vi.fn(() => p.at),
    getDuration: vi.fn(() => 212),
    getPlayerState: vi.fn(() => p.state),
    seekTo: vi.fn(),
    playVideo: vi.fn(),
    pauseVideo: vi.fn(),
    setVolume: vi.fn((v: number) => {
      p.volume = v;
    }),
    getVolume: vi.fn(() => p.volume),
    isMuted: vi.fn(() => p.muted),
    mute: vi.fn(() => {
      p.muted = true;
    }),
    unMute: vi.fn(() => {
      p.muted = false;
    }),
    destroy: vi.fn(),
  };
  return p;
}

const clock = (anchorPositionSec: number, rate: 0 | 1 = 1) => ({
  anchorServerMs: NOW,
  anchorPositionSec,
  rate,
});

describe("loadYouTubeApi", () => {
  afterEach(() => vi.useRealTimers());

  it("gives up on a script that never brings the API, so the next song retries", async () => {
    vi.useFakeTimers();
    const first = loadYouTubeApi();
    const failed = expect(first).rejects.toThrow("didn't load");
    vi.advanceTimersByTime(API_LOAD_TIMEOUT_MS);
    await failed;
    expect(document.querySelectorAll('script[src*="iframe_api"]')).toHaveLength(
      0
    );
    const second = loadYouTubeApi();
    expect(second).not.toBe(first);
    const api = { Player: vi.fn(() => fakePlayer()) };
    (window as unknown as { YT: unknown }).YT = api;
    (
      window as unknown as { onYouTubeIframeAPIReady(): void }
    ).onYouTubeIframeAPIReady();
    await expect(second).resolves.toBe(api);
    expect(await loadYouTubeApi()).toBe(api);
    delete (window as unknown as { YT?: unknown }).YT;
  });

  it("fails once, and an old failure can't drop a newer attempt", async () => {
    vi.useFakeTimers();
    const first = loadYouTubeApi();
    const failedFirst = expect(first).rejects.toThrow();
    vi.advanceTimersByTime(10_000);
    const script = [
      ...document.querySelectorAll<HTMLScriptElement>(
        'script[src*="iframe_api"]'
      ),
    ].at(-1)!;
    script.onerror!(new Event("error"));
    await failedFirst;
    const second = loadYouTubeApi();
    const failedSecond = expect(second).rejects.toThrow();
    vi.advanceTimersByTime(5_000); // the first attempt's own timeout fires now
    expect(loadYouTubeApi()).toBe(second);
    vi.advanceTimersByTime(10_000);
    await failedSecond;
  });
});

describe("followClock", () => {
  const base = {
    serverNow: NOW,
    durationSec: 300,
    volume: 0.5,
    muted: false,
    soundAllowed: true,
    leader: true,
    clockChanged: false,
    sinceSeekMs: Infinity,
  };

  it("plays at the host's volume, seeking only when the clock moves", () => {
    const p = fakePlayer(YT_STATE.cued, 0);
    followClock(p, { ...base, clock: clock(30) });
    expect(p.seekTo).not.toHaveBeenCalled();
    expect(p.playVideo).toHaveBeenCalled();
    expect(p.setVolume).toHaveBeenCalledWith(50);
    followClock(p, { ...base, clock: clock(30), clockChanged: true });
    expect(p.seekTo).toHaveBeenCalledWith(30, true);
  });

  it("tells the player about sound only when it differs", () => {
    const p = fakePlayer(YT_STATE.playing, 0);
    for (let i = 0; i < 4; i++) followClock(p, { ...base, clock: clock(0) });
    expect(p.unMute).toHaveBeenCalledTimes(1);
    expect(p.setVolume).toHaveBeenCalledTimes(1);
    followClock(p, { ...base, volume: 0.8, clock: clock(0) });
    expect(p.setVolume).toHaveBeenLastCalledWith(80);
    expect(p.unMute).toHaveBeenCalledTimes(1);
  });

  it("plays muted until the page may play sound", () => {
    const p = fakePlayer(YT_STATE.cued, 0);
    followClock(p, { ...base, soundAllowed: false, clock: clock(0) });
    expect(p.playVideo).toHaveBeenCalled();
    expect(p.unMute).not.toHaveBeenCalled();
    expect(p.isMuted()).toBe(true);
    followClock(p, { ...base, clock: clock(0) });
    expect(p.isMuted()).toBe(false);
  });

  it("pauses when the host pauses, and leaves an ended video alone", () => {
    const p = fakePlayer(YT_STATE.playing, 10);
    followClock(p, { ...base, clock: clock(10, 0) });
    expect(p.pauseVideo).toHaveBeenCalled();
    const ended = fakePlayer(YT_STATE.ended, 300);
    followClock(ended, { ...base, clock: clock(300) });
    expect(ended.playVideo).not.toHaveBeenCalled();
  });

  it("keeps mirrors muted and catches them up when they drift", () => {
    const p = fakePlayer(YT_STATE.playing, 10);
    p.muted = false;
    followClock(p, { ...base, leader: false, clock: clock(20) });
    expect(p.mute).toHaveBeenCalled();
    expect(p.unMute).not.toHaveBeenCalled();
    expect(p.seekTo).toHaveBeenCalledWith(20, true);
    // Not again straight away: a slow mirror gets time to buffer.
    p.seekTo.mockClear();
    followClock(p, {
      ...base,
      leader: false,
      clock: clock(20),
      sinceSeekMs: 250,
    });
    expect(p.seekTo).not.toHaveBeenCalled();
  });

  it("plays an ended video again when the host restarts it", () => {
    const p = fakePlayer(YT_STATE.ended, 300);
    expect(
      followClock(p, { ...base, clock: clock(0), clockChanged: true })
    ).toBe(true);
    expect(p.seekTo).toHaveBeenCalledWith(0, true);
    expect(p.playVideo).toHaveBeenCalled();
  });

  it("names YouTube's refusals", () => {
    expect(playerErrorMessage(150)).toMatch(/blocks/);
    expect(playerErrorMessage(100)).toMatch(/removed/);
    expect(playerErrorMessage(2)).toMatch(/invalid/);
    expect(playerErrorMessage(5)).toMatch(/\(5\)/);
  });
});

/** A YouTube API whose one player the test drives. */
function fakeApi() {
  const player = fakePlayer();
  let options: PlayerOptions | null = null;
  const api: YouTubeApi = {
    Player: function (_el: HTMLElement, o: PlayerOptions) {
      options = o;
      return player as YouTubePlayer;
    } as unknown as YouTubeApi["Player"],
  };
  const events = () => options!.events!;
  return { api, player, events, options: () => options };
}

function ytSnapshot(phase: "bumper" | "song", over = {}): RoomSnapshot {
  const snap = onStage(1, { positionSec: 0 }, over);
  snap.currentItem!.track = YT;
  if (phase === "bumper") {
    snap.phase = { ...snap.phase, phase: "bumper", clock: null };
  }
  return snap;
}

describe("YouTubeLayer", () => {
  let reports: PlaybackReport[];
  const report = (r: PlaybackReport) => void reports.push(r);

  beforeEach(() => {
    reports = [];
  });

  async function mount(snap: RoomSnapshot, yt = fakeApi()) {
    const loadApi = () => Promise.resolve(yt.api);
    const view = render(
      <YouTubeLayer
        snapshot={snap}
        serverNow={NOW}
        report={report}
        loadApi={loadApi}
      />
    );
    await act(async () => {});
    act(() => yt.events().onReady!());
    const rerender = (s: RoomSnapshot) =>
      view.rerender(
        <YouTubeLayer
          snapshot={s}
          serverNow={NOW}
          report={report}
          loadApi={loadApi}
        />
      );
    return { ...yt, rerender };
  }

  it("loads the video hidden during the bumper, then plays and reports", async () => {
    const yt = await mount(ytSnapshot("bumper"));
    expect(yt.options()!.videoId).toBe(YT.sourceId);
    expect(yt.options()!.playerVars).toMatchObject({ controls: 0, rel: 0 });
    expect(yt.options()!.host).toBe("https://www.youtube.com");
    expect(screen.getByTestId("youtube-layer")).toHaveClass("invisible");
    expect(yt.player.playVideo).not.toHaveBeenCalled();

    yt.rerender(ytSnapshot("song"));
    expect(yt.player.playVideo).toHaveBeenCalled();
    expect(screen.getByTestId("youtube-buffering")).toBeInTheDocument();
    yt.player.at = 1;
    act(() => yt.events().onStateChange!({ data: YT_STATE.playing }));
    expect(screen.queryByTestId("youtube-buffering")).toBeNull();
    expect(reports).toEqual([
      {
        kind: "progress",
        queueItemId: "q_item000001",
        positionSec: 1,
        durationSec: 212,
      },
    ]);
    act(() => yt.events().onStateChange!({ data: YT_STATE.ended }));
    act(() => yt.events().onStateChange!({ data: YT_STATE.ended }));
    expect(reports.filter(r => r.kind === "ended")).toHaveLength(1);
  });

  it("reports a refused video once the song starts, and only once", async () => {
    const yt = await mount(ytSnapshot("bumper"));
    act(() => yt.events().onError!({ data: 150 }));
    expect(reports).toEqual([]);
    yt.rerender(ytSnapshot("song"));
    expect(reports).toEqual([
      {
        kind: "error",
        queueItemId: "q_item000001",
        message: playerErrorMessage(150),
      },
    ]);
    expect(screen.getByTestId("youtube-buffering")).toHaveTextContent(/blocks/);
  });

  it("reports again after the host restarts an ended video", async () => {
    const yt = await mount(ytSnapshot("song"));
    act(() => yt.events().onStateChange!({ data: YT_STATE.ended }));
    const restarted = ytSnapshot("song");
    restarted.phase.clock = {
      ...restarted.phase.clock!,
      anchorServerMs: NOW + 1,
    };
    yt.rerender(restarted);
    act(() => yt.events().onStateChange!({ data: YT_STATE.playing }));
    act(() => yt.events().onStateChange!({ data: YT_STATE.ended }));
    expect(reports.filter(r => r.kind === "ended")).toHaveLength(2);
  });

  it("leaves out a length the server can't take (live, over 4 h)", async () => {
    const yt = await mount(ytSnapshot("song"));
    yt.player.getDuration.mockReturnValue(5 * 60 * 60);
    act(() => yt.events().onStateChange!({ data: YT_STATE.playing }));
    expect(reports[0]).not.toHaveProperty("durationSec");
  });

  it("shows the paused frame, not the loading screen, while the host pauses", async () => {
    const paused = onStage(1, { positionSec: 5, paused: true });
    paused.currentItem!.track = YT;
    await mount(paused);
    expect(screen.queryByTestId("youtube-buffering")).toBeNull();
  });

  it("shows an error only on the main TV", async () => {
    const yt = await mount(ytSnapshot("song", { you: { tvRole: "mirror" } }));
    act(() => yt.events().onError!({ data: 150 }));
    expect(screen.getByTestId("youtube-buffering")).toHaveTextContent(
      "Getting the video ready"
    );
  });

  it("forgets a mirror's error once it plays, so promotion doesn't fail the song", async () => {
    const yt = await mount(ytSnapshot("song", { you: { tvRole: "mirror" } }));
    act(() => yt.events().onError!({ data: 5 }));
    act(() => yt.events().onStateChange!({ data: YT_STATE.playing }));
    yt.rerender(ytSnapshot("song"));
    expect(reports.filter(r => r.kind === "error")).toEqual([]);
  });

  it("reports a mirror's refused video once it becomes the main TV", async () => {
    const yt = await mount(ytSnapshot("song", { you: { tvRole: "mirror" } }));
    act(() => yt.events().onError!({ data: 150 }));
    expect(reports).toEqual([]);
    yt.rerender(ytSnapshot("song"));
    yt.rerender(ytSnapshot("song"));
    expect(reports).toEqual([
      {
        kind: "error",
        queueItemId: "q_item000001",
        message: playerErrorMessage(150),
      },
    ]);
  });

  it("reports a mirror's ended video once it becomes the main TV", async () => {
    const yt = await mount(ytSnapshot("song", { you: { tvRole: "mirror" } }));
    act(() => yt.events().onStateChange!({ data: YT_STATE.ended }));
    expect(reports).toEqual([]);
    yt.rerender(ytSnapshot("song"));
    expect(reports.filter(r => r.kind === "ended")).toHaveLength(1);
  });

  it("plays muted with a hint until someone clicks or presses a key on the TV", async () => {
    Object.defineProperty(navigator, "userActivation", {
      value: { hasBeenActive: false },
      configurable: true,
    });
    try {
      const yt = await mount(ytSnapshot("song"));
      expect(yt.player.playVideo).toHaveBeenCalled();
      expect(yt.player.isMuted()).toBe(true);
      expect(screen.getByTestId("youtube-sound-hint")).toBeVisible();
      fireEvent.keyDown(window, { key: "Enter" });
      expect(screen.queryByTestId("youtube-sound-hint")).toBeNull();
      expect(yt.player.isMuted()).toBe(false);
    } finally {
      delete (navigator as { userActivation?: unknown }).userActivation;
    }
  });

  it("leaves reporting to the main TV", async () => {
    const yt = await mount(ytSnapshot("song", { you: { tvRole: "mirror" } }));
    act(() => yt.events().onStateChange!({ data: YT_STATE.playing }));
    expect(reports).toEqual([]);
    expect(yt.player.isMuted()).toBe(true);
    expect(yt.player.unMute).not.toHaveBeenCalled();
  });

  describe("with fake timers", () => {
    beforeEach(() => vi.useFakeTimers());
    afterEach(() => vi.useRealTimers());

    it("reports progress every few seconds and offers a tap when autoplay is blocked", async () => {
      const yt = await mount(ytSnapshot("song"));
      act(() => vi.advanceTimersByTime(REPORT_EVERY_MS));
      expect(reports).toHaveLength(1);
      act(() => vi.advanceTimersByTime(3_000));
      fireEvent.click(screen.getByTestId("youtube-unblock"));
      expect(yt.player.playVideo).toHaveBeenCalled();
      act(() => yt.events().onStateChange!({ data: YT_STATE.playing }));
      expect(screen.queryByTestId("youtube-unblock")).toBeNull();
    });

    it("fails a song whose video stalls, even after the tap offer", async () => {
      const yt = await mount(ytSnapshot("song"));
      act(() => yt.events().onStateChange!({ data: YT_STATE.buffering }));
      act(() => vi.advanceTimersByTime(STALL_LIMIT_MS));
      expect(reports.at(-1)).toMatchObject({
        kind: "error",
        message: "The video stopped loading",
      });
    });

    it("fails a stall even when buffering flaps between states", async () => {
      const yt = await mount(ytSnapshot("song"));
      for (let i = 0; i < 5; i++) {
        act(() => yt.events().onStateChange!({ data: YT_STATE.buffering }));
        act(() => vi.advanceTimersByTime(5_000));
        act(() => yt.events().onStateChange!({ data: YT_STATE.unstarted }));
        act(() => vi.advanceTimersByTime(5_000));
      }
      expect(reports.at(-1)).toMatchObject({ kind: "error" });
    });

    it("fails the song when the player never loads", async () => {
      render(
        <YouTubeLayer
          snapshot={ytSnapshot("song")}
          serverNow={NOW}
          report={report}
          loadApi={() => new Promise(() => {})}
        />
      );
      act(() => vi.advanceTimersByTime(LOAD_TIMEOUT_MS));
      expect(reports).toEqual([
        expect.objectContaining({
          kind: "error",
          message: "The YouTube player didn't load",
        }),
      ]);
    });
  });

  it("fails the song when the API script fails", async () => {
    render(
      <YouTubeLayer
        snapshot={ytSnapshot("song")}
        serverNow={NOW}
        report={report}
        loadApi={() => Promise.reject(new Error("blocked by the network"))}
      />
    );
    await act(async () => {});
    expect(reports).toEqual([
      expect.objectContaining({
        kind: "error",
        message: "blocked by the network",
      }),
    ]);
  });
});

describe("TV with a YouTube song", () => {
  beforeEach(() => resetParty());

  it("puts the video behind the song screen, without the placeholder", () => {
    setParty(
      { status: "joined", snapshot: ytSnapshot("song") },
      fakeConnection()
    );
    render(<TvApp />);
    expect(screen.getByTestId("youtube-layer")).toBeInTheDocument();
    expect(screen.getByTestId("current-song-title")).toHaveTextContent(
      YT.title
    );
    expect(screen.queryByTestId("video-placeholder")).toBeNull();
  });

  it("never loads YouTube's player while the server fetches a copy (yt-dlp first)", () => {
    const fetching = (phase: "bumper" | "song") => {
      const snap = ytSnapshot(phase);
      snap.rules.forceYtdlp = "on";
      snap.download = {
        queueItemId: snap.currentItem!.id,
        status: "fetching",
        url: null,
      };
      return snap;
    };
    setParty(
      { status: "joined", snapshot: fetching("bumper") },
      fakeConnection()
    );
    const view = render(<TvApp />);
    expect(screen.queryByTestId("youtube-layer")).toBeNull();
    setParty(
      { status: "joined", snapshot: fetching("song") },
      fakeConnection()
    );
    view.rerender(<TvApp />);
    expect(screen.queryByTestId("youtube-layer")).toBeNull();
    expect(screen.getByTestId("local-video-fetching")).toHaveTextContent(
      "Getting the video ready"
    );
  });
});

function respond(body: unknown, status = 200) {
  return Promise.resolve(new Response(JSON.stringify(body), { status }));
}

describe("YouTube search on the phone", () => {
  let fetchMock: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    forgetYouTubeSearchEnabled();
    fetchMock = vi.fn((url: string) =>
      url === "/api/config"
        ? respond({ youtubeSearch: false })
        : respond({ query: "q", tracks: [YT] })
    );
    vi.stubGlobal("fetch", fetchMock);
  });

  it("sends this phone's token with the query", async () => {
    await searchYouTube(
      " abba ",
      ["tok"],
      fetchMock as unknown as typeof fetch
    );
    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe("/api/catalog/search?q=abba&source=youtube");
    expect(init.headers).toEqual({ "x-party-token": "tok" });
  });

  it("tries the host token when the guest token is stale", async () => {
    fetchMock.mockImplementationOnce(() =>
      respond({ code: "NOT_JOINED", message: "Join" }, 401)
    );
    const result = await searchYouTube(
      "abba",
      ["stale", "host"],
      fetchMock as unknown as typeof fetch
    );
    expect(result.tracks).toEqual([YT]);
    expect(fetchMock.mock.calls[1][1].headers).toEqual({
      "x-party-token": "host",
    });
  });

  it("hides a length that is only an estimate", () => {
    render(
      <ul>
        <TrackRow
          track={{ ...YT, durationSec: YOUTUBE_ESTIMATED_SEC }}
          onAdd={vi.fn()}
        />
        <TrackRow track={YT} onAdd={vi.fn()} />
      </ul>
    );
    const [estimated, real] = screen.getAllByTestId("song-artist");
    expect(estimated.textContent).not.toMatch(/10:00/);
    expect(real).toHaveTextContent("10:10");
  });

  it("doesn't take a song name with 'youtube' in it for a link", async () => {
    render(
      <YouTubeSearch
        query="youtube rewind"
        onAdd={vi.fn()}
        tokens={() => ["t"]}
      />
    );
    await act(async () => {});
    expect(screen.getByTestId("youtube-hint")).toBeInTheDocument();
  });

  it("asks for a link when the party has no API key", async () => {
    render(<YouTubeSearch query="abba" onAdd={vi.fn()} tokens={() => ["t"]} />);
    await act(async () => {});
    expect(screen.getByTestId("youtube-hint")).toHaveTextContent(
      /Paste a YouTube link/
    );
    expect(screen.queryByTestId("youtube-search-button")).toBeNull();
  });

  it("finds a pasted link and adds it", async () => {
    const onAdd = vi.fn();
    render(
      <YouTubeSearch
        query="https://youtu.be/dQw4w9WgXcQ"
        onAdd={onAdd}
        tokens={() => ["t"]}
      />
    );
    const button = screen.getByTestId("youtube-search-button");
    expect(button).toHaveTextContent("Find this YouTube video");
    await act(async () => fireEvent.click(button));
    fireEvent.click(screen.getByTestId("add-song-button"));
    expect(onAdd).toHaveBeenCalledWith(YT);
  });

  it("sends only the link from text shared by the YouTube app", async () => {
    render(
      <YouTubeSearch
        query="Check this out! https://youtu.be/dQw4w9WgXcQ?si=xyz"
        onAdd={vi.fn()}
        tokens={() => ["t"]}
      />
    );
    await act(async () =>
      fireEvent.click(screen.getByTestId("youtube-search-button"))
    );
    const url = String(fetchMock.mock.calls.at(-1)![0]);
    expect(new URL(url, "http://x").searchParams.get("q")).toBe(
      "https://youtu.be/dQw4w9WgXcQ?si=xyz"
    );
  });

  it("searches by name when the party has a key, and shows notices and errors", async () => {
    fetchMock.mockImplementation((url: string) =>
      url === "/api/config"
        ? respond({ youtubeSearch: true })
        : respond({ query: "q", tracks: [], notice: "Resting" })
    );
    const view = render(
      <YouTubeSearch query="abba" onAdd={vi.fn()} tokens={() => ["t"]} />
    );
    await act(async () => {});
    const button = screen.getByTestId("youtube-search-button");
    expect(button).toHaveTextContent("Search YouTube for “abba”");
    await act(async () => fireEvent.click(button));
    expect(screen.getByTestId("youtube-notice")).toHaveTextContent("Resting");
    await act(async () => fireEvent.click(screen.getByTestId("youtube-retry")));
    expect(
      fetchMock.mock.calls.filter(([u]) => String(u).includes("source=youtube"))
    ).toHaveLength(2);

    fetchMock.mockImplementation((url: string) =>
      url === "/api/config"
        ? respond({ youtubeSearch: true })
        : respond({ code: "RATE_LIMITED", message: "Lots of searches" }, 429)
    );
    view.rerender(
      <YouTubeSearch
        key="b"
        query="queen"
        onAdd={vi.fn()}
        tokens={() => ["t"]}
      />
    );
    await act(async () => {});
    await act(async () =>
      fireEvent.click(screen.getByTestId("youtube-search-button"))
    );
    expect(screen.getByTestId("youtube-error")).toHaveTextContent(
      "Lots of searches"
    );
  });
});

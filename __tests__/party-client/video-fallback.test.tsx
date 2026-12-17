import { act, fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import type { PlaybackReport } from "@karaoke/shared";
import { VideoFallback, formatBytes } from "@/components/admin/VideoFallback";
import { LocalVideoLayer, realLength } from "@/components/tv/LocalVideoLayer";
import { NOW, onStage, snapshot } from "./fixtures";
import { fakeConnection } from "./mockParty";

describe("VideoFallback", () => {
  it("explains what's missing when the server has no yt-dlp", () => {
    render(
      <VideoFallback
        connection={fakeConnection() as never}
        snapshot={snapshot()}
      />
    );
    expect(screen.getByTestId("video-fallback-unavailable")).toBeVisible();
    expect(screen.queryByTestId("video-fallback-toggle")).toBeNull();
  });

  it("switches the fallback on and clears the copies, showing their size", () => {
    const connection = fakeConnection();
    render(
      <VideoFallback
        connection={connection as never}
        snapshot={snapshot({
          rules: {
            videoFallback: "off",
            forceYtdlp: "off",
            videoCacheBytes: 300 * 1024 * 1024,
            videoCacheSongs: 5,
          },
        })}
      />
    );
    fireEvent.click(screen.getByTestId("video-fallback-toggle"));
    expect(connection.act).toHaveBeenLastCalledWith("set-video-fallback", {
      on: true,
    });
    expect(screen.getByTestId("video-cache-size")).toHaveTextContent("300 MB");
    fireEvent.click(screen.getByTestId("video-cache-clear"));
    expect(connection.act).toHaveBeenLastCalledWith("clear-video-cache", {});
    fireEvent.click(screen.getByTestId("force-ytdlp-toggle"));
    expect(connection.act).toHaveBeenLastCalledWith("set-force-ytdlp", {
      on: true,
    });
    fireEvent.change(screen.getByTestId("video-cache-songs"), {
      target: { value: "10" },
    });
    expect(connection.act).toHaveBeenLastCalledWith("set-video-cache-songs", {
      songs: 10,
    });
    expect(formatBytes(0)).toBe("0 B");
    expect(formatBytes(1000)).toBe("under 1 MB");
    expect(formatBytes(3 * 1024 ** 3)).toBe("3.0 GB");
  });
});

describe("LocalVideoLayer", () => {
  it("reports the copy's real length once the video knows it", () => {
    expect(realLength({ duration: 212.5 })).toEqual({ durationSec: 212.5 });
    expect(realLength({ duration: NaN })).toEqual({});
    expect(realLength({ duration: Infinity })).toEqual({});
  });

  const withDownload = (url: string | null) => {
    const snap = onStage(1, { positionSec: 0 });
    const queueItemId = snap.currentItem!.id;
    snap.download = url
      ? { queueItemId, status: "ready", url }
      : { queueItemId, status: "fetching", url: null };
    return snap;
  };

  it("waits while the copy downloads", () => {
    render(
      <LocalVideoLayer
        snapshot={withDownload(null)}
        serverNow={NOW}
        report={vi.fn()}
      />
    );
    expect(screen.getByTestId("local-video-fetching")).toBeVisible();
    // No progress from yt-dlp yet: the bar slides.
    expect(screen.getByRole("progressbar")).not.toHaveAttribute(
      "aria-valuenow"
    );
  });

  it("fills the progress bar as the copy downloads", () => {
    const snap = withDownload(null);
    snap.download = { ...snap.download!, status: "fetching", progress: 0.42 };
    render(
      <LocalVideoLayer snapshot={snap} serverNow={NOW} report={vi.fn()} />
    );
    expect(screen.getByRole("progressbar")).toHaveAttribute(
      "aria-valuenow",
      "42"
    );
    expect(screen.getByTestId("local-video-fetching")).toHaveTextContent("42%");
  });

  it("says it's finishing once the download is done but the file isn't", () => {
    const snap = withDownload(null);
    snap.download = { ...snap.download!, status: "fetching", progress: 1 };
    render(
      <LocalVideoLayer snapshot={snap} serverNow={NOW} report={vi.fn()} />
    );
    expect(screen.getByRole("progressbar")).not.toHaveAttribute(
      "aria-valuenow"
    );
    expect(screen.getByTestId("local-video-fetching")).toHaveTextContent(
      "Finishing the video"
    );
  });

  it("starts muted with a hint, without a tap, until sound is allowed", async () => {
    Object.defineProperty(navigator, "userActivation", {
      value: { hasBeenActive: false },
      configurable: true,
    });
    const play = vi
      .spyOn(HTMLMediaElement.prototype, "play")
      .mockImplementation(() => Promise.resolve());
    try {
      render(
        <LocalVideoLayer
          snapshot={withDownload("/media/video/dQw4w9WgXcQ.mp4")}
          serverNow={NOW}
          report={vi.fn()}
        />
      );
      await act(async () => {});
      const video = screen.getByTestId("local-video") as HTMLVideoElement;
      expect(play).toHaveBeenCalled();
      expect(video.muted).toBe(true);
      expect(screen.getByTestId("youtube-sound-hint")).toBeVisible();
      expect(screen.queryByTestId("local-video-unblock")).toBeNull();
      fireEvent.keyDown(window, { key: "Enter" });
      expect(screen.queryByTestId("youtube-sound-hint")).toBeNull();
      expect(video.muted).toBe(false);
    } finally {
      play.mockRestore();
      delete (navigator as { userActivation?: unknown }).userActivation;
    }
  });

  it("plays the copy on the clock and reports its end and failures", async () => {
    const play = vi
      .spyOn(HTMLMediaElement.prototype, "play")
      .mockImplementation(() => Promise.resolve());
    const reports: PlaybackReport[] = [];
    const snap = withDownload("/media/video/dQw4w9WgXcQ.mp4");
    render(
      <LocalVideoLayer
        snapshot={snap}
        serverNow={NOW}
        report={r => reports.push(r)}
      />
    );
    const video = screen.getByTestId("local-video") as HTMLVideoElement;
    expect(video).toHaveAttribute("src", "/media/video/dQw4w9WgXcQ.mp4");
    expect(play).toHaveBeenCalled();
    fireEvent.ended(video);
    fireEvent.error(video);
    expect(reports.map(r => r.kind)).toEqual(["ended", "error"]);
    play.mockRestore();
  });

  it("reports a failure a mirror saw once it becomes the main TV", () => {
    const play = vi
      .spyOn(HTMLMediaElement.prototype, "play")
      .mockImplementation(() => Promise.resolve());
    const reports: PlaybackReport[] = [];
    const url = "/media/video/dQw4w9WgXcQ.mp4";
    const mirror = withDownload(url);
    mirror.you = { ...mirror.you, tvRole: "mirror" };
    const view = render(
      <LocalVideoLayer
        snapshot={mirror}
        serverNow={NOW}
        report={r => reports.push(r)}
      />
    );
    const video = screen.getByTestId("local-video") as HTMLVideoElement;
    Object.defineProperty(video, "error", { value: { code: 4 } });
    fireEvent.error(video);
    expect(reports).toEqual([]);
    view.rerender(
      <LocalVideoLayer
        snapshot={withDownload(url)}
        serverNow={NOW}
        report={r => reports.push(r)}
      />
    );
    expect(reports.map(r => r.kind)).toEqual(["error"]);
    play.mockRestore();
  });

  it("offers a tap when the browser blocks the video", async () => {
    const play = vi
      .spyOn(HTMLMediaElement.prototype, "play")
      .mockImplementation(() => Promise.reject(new Error("blocked")));
    render(
      <LocalVideoLayer
        snapshot={withDownload("/media/video/dQw4w9WgXcQ.mp4")}
        serverNow={NOW}
        report={vi.fn()}
      />
    );
    await act(async () => {});
    const before = play.mock.calls.length;
    fireEvent.click(screen.getByTestId("local-video-unblock"));
    expect(play.mock.calls.length).toBeGreaterThan(before);
    play.mockRestore();
  });
});

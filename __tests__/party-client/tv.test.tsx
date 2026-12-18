import { act, fireEvent, render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  YOUTUBE_ACCOUNT_URL,
  YOUTUBE_SIGN_IN_URL,
  YouTubeAccount,
} from "@/components/tv/YouTubeAccount";
import { TvApp } from "@/components/tv/TvApp";
import { forgetJoinAddress } from "@/party/joinAddress";
import { lineIndexAt, mockLyricLines } from "@/components/tv/mockLyrics";
import { BOB, NOW, item, onStage, snapshot, track } from "./fixtures";
import {
  fakeConnection,
  resetParty,
  setParty,
  type FakeConnection,
} from "./mockParty";

vi.mock("@/party/PartyProvider", () => import("./mockParty"));

let connection: FakeConnection;

beforeEach(() => {
  resetParty();
  connection = fakeConnection();
});

const show = (snap = snapshot(), over = {}) => {
  setParty({ status: "joined", snapshot: snap, ...over }, connection);
  return render(<TvApp />);
};

describe("TvApp", () => {
  it("shows connecting and outdated screens", () => {
    render(<TvApp />);
    expect(screen.getByTestId("status-connecting")).toBeInTheDocument();
    act(() => setParty({ status: "outdated" }, connection));
    expect(screen.getByTestId("status-outdated")).toBeInTheDocument();
  });

  it("shows the lobby with the room code and online guests", async () => {
    const snap = snapshot({ guests: [{ ...BOB, online: false }] });
    const { unmount } = show(snap);
    expect(screen.getByTestId("room-code")).toHaveTextContent("KRAZ");
    expect(await screen.findByTestId("qr-code")).toBeInTheDocument();
    expect(screen.queryByTestId("lobby-guests")).toBeNull();
    unmount();
    show();
    expect(screen.getByTestId("lobby-guests")).toHaveTextContent("Alice");
    expect(screen.getByTestId("connection-status")).toHaveTextContent(
      "Connected"
    );
  });

  it("shows the bumper countdown", () => {
    const current = item(1, undefined, "on-stage");
    show(
      snapshot({
        currentItem: current,
        phase: {
          phase: "bumper",
          endsAt: NOW + 4200,
          currentItemId: current.id,
        },
      })
    );
    expect(screen.getByTestId("next-song-title")).toHaveTextContent("Song 1");
    expect(screen.getByTestId("countdown-timer")).toHaveTextContent("5");
    // Not in the lobby: the room code moves to the corner.
    expect(screen.getByText("KRAZ")).toBeInTheDocument();
  });

  it("shows the video's download progress during the bumper", () => {
    const current = item(1, undefined, "on-stage");
    show(
      snapshot({
        currentItem: current,
        phase: {
          phase: "bumper",
          endsAt: NOW + 4200,
          currentItemId: current.id,
        },
        download: {
          queueItemId: current.id,
          status: "fetching",
          url: null,
          progress: 0.3,
        },
      })
    );
    expect(screen.getByTestId("bumper-video-progress")).toHaveTextContent(
      "30%"
    );
  });

  it("warns under the corner QR when phones can't open the TV's address", async () => {
    forgetJoinAddress();
    vi.stubGlobal(
      "fetch",
      vi.fn(() =>
        Promise.resolve({
          ok: true,
          json: () => Promise.resolve({ baseUrl: null, pageReachable: false }),
        })
      )
    );
    show(onStage(1), { connected: true });
    expect(
      await screen.findByTestId("join-address-warning-corner")
    ).toHaveTextContent("PUBLIC_URL");
    forgetJoinAddress();
  });

  it("shows lyrics and progress by the server clock, with what's next", () => {
    show(
      onStage(
        1,
        { positionSec: 45 },
        { queue: { scope: "full", items: [item(2, BOB), item(3)] } }
      )
    );
    expect(screen.getByTestId("current-song-title")).toHaveTextContent(
      "Song 1"
    );
    expect(screen.getByTestId("playback-current-time")).toHaveTextContent(
      "0:45"
    );
    expect(screen.getByTestId("playback-duration")).toHaveTextContent("1:30");
    expect(screen.getByTestId("progress-bar-fill")).toHaveStyle({
      width: "50%",
    });
    expect(screen.getByTestId("current-lyric")).toBeInTheDocument();
    expect(screen.queryByTestId("paused-indicator")).toBeNull();
    expect(screen.getByTestId("next-up-sidebar")).toHaveTextContent("Song 2");
  });

  it("marks a paused song and shows a placeholder without lyrics", () => {
    const snap = onStage(1, { paused: true });
    snap.currentItem!.track = track(1, { hasLyrics: false });
    const { unmount } = show(snap);
    expect(screen.getByTestId("paused-indicator")).toBeInTheDocument();
    expect(screen.getByTestId("video-placeholder")).toHaveTextContent(
      "No lyrics"
    );
    expect(screen.queryByTestId("next-up-sidebar")).toBeNull();
    unmount();
    const video = onStage(1);
    video.currentItem!.track = track(1, { kind: "video" });
    show(video);
    expect(screen.getByTestId("video-placeholder")).toHaveTextContent("Video");
  });

  it("shows the score with who's next", () => {
    const current = item(1, undefined, "on-stage");
    show(
      snapshot({
        currentItem: current,
        queue: { scope: "full", items: [item(2, BOB)] },
        lastScore: {
          queueItemId: current.id,
          guestId: current.guestId,
          title: "Song 1",
          rating: { grade: "B+", score: 84, message: "Nice one" },
        },
        phase: {
          phase: "score",
          endsAt: NOW + 5000,
          currentItemId: current.id,
        },
      })
    );
    expect(screen.getByTestId("performance-rating")).toHaveTextContent("B+");
    expect(screen.getByTestId("score-next-up")).toHaveTextContent(
      "Bob with Song 2"
    );
  });

  it("shows the stopped screen, a notice and the mirror badge", () => {
    show(
      snapshot({
        phase: { phase: "stopped" },
        queue: { scope: "full", items: [item(2, BOB)] },
        you: { tvRole: "mirror" },
      }),
      { notice: "Lost the host", connected: false }
    );
    expect(screen.getByTestId("stopped-screen")).toHaveTextContent(
      "Bob is next with Song 2"
    );
    expect(screen.getByRole("alert")).toHaveTextContent("Lost the host");
    expect(screen.getByTestId("mirror-badge")).toBeInTheDocument();
    expect(screen.getByTestId("connection-status")).toHaveTextContent(
      "Reconnecting"
    );
  });

  it("opens the host panel with H, asks for the PIN, then shows controls", async () => {
    show(snapshot({ rules: { pinSet: true } }));
    fireEvent.keyDown(window, { key: "H" });
    const panel = screen.getByTestId("host-controls");
    expect(panel).toHaveTextContent("Enter the host PIN");
    // Typing an "h" in the PIN field must not close the panel.
    fireEvent.keyDown(screen.getByTestId("pin-input"), { key: "h" });
    expect(screen.getByTestId("host-controls")).toBeInTheDocument();
    fireEvent.click(screen.getByLabelText("Close host controls"));
    expect(screen.queryByTestId("host-controls")).toBeNull();

    act(() =>
      setParty({
        snapshot: snapshot({
          you: { isHost: true, tvRole: "mirror" },
          tvs: [
            { id: "tv_main0001", number: 1, role: "main", you: false },
            { id: "tv_self0001", number: 2, role: "mirror", you: true },
          ],
        }),
      })
    );
    expect(screen.getByTestId("tv-number")).toHaveTextContent("TV 2");
    fireEvent.keyDown(window, { key: "h" });
    fireEvent.click(screen.getByTestId("tv-claim-button"));
    expect(connection.act).toHaveBeenCalledWith("tv-claim", {
      tvId: "tv_self0001",
    });
    fireEvent.click(screen.getByTestId("skip-button"));
    expect(connection.act).toHaveBeenCalledWith("skip");
  });

  it("opens the host panel from a remote: the menu key or the hidden gear", () => {
    show(snapshot({ you: { isHost: true, tvRole: "main" } }));
    fireEvent.keyDown(window, { key: "ContextMenu" });
    expect(screen.getByTestId("youtube-account")).toBeInTheDocument();
    fireEvent.click(screen.getByTestId("tv-settings-button"));
    expect(screen.queryByTestId("host-controls")).toBeNull();
    fireEvent.click(screen.getByTestId("tv-settings-button"));
    expect(screen.getByTestId("host-controls")).toBeInTheDocument();
  });

  it("keeps YouTube sign-in behind the host PIN", () => {
    show(snapshot({ rules: { pinSet: true } }));
    fireEvent.keyDown(window, { key: "h" });
    expect(screen.queryByTestId("youtube-account")).toBeNull();
  });
});

describe("YouTube account on the TV", () => {
  it("opens Google's sign-in and the Premium page in a new tab", () => {
    const open = vi.fn(() => true);
    render(<YouTubeAccount open={open} />);
    fireEvent.click(screen.getByTestId("youtube-sign-in"));
    expect(open).toHaveBeenCalledWith(YOUTUBE_SIGN_IN_URL);
    expect(YOUTUBE_SIGN_IN_URL).toMatch(/^https:\/\/accounts\.google\.com\//);
    fireEvent.click(screen.getByTestId("youtube-check-account"));
    expect(open).toHaveBeenLastCalledWith(YOUTUBE_ACCOUNT_URL);
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("cuts the new tab off from the party page, and says when it's blocked", () => {
    const tab = { opener: window } as unknown as Window;
    const spy = vi.spyOn(window, "open").mockReturnValueOnce(tab);
    render(<YouTubeAccount />);
    fireEvent.click(screen.getByTestId("youtube-sign-in"));
    expect(spy).toHaveBeenCalledWith(YOUTUBE_SIGN_IN_URL, "_blank");
    expect(tab.opener).toBeNull();
    spy.mockReturnValueOnce(null);
    fireEvent.click(screen.getByTestId("youtube-check-account"));
    expect(screen.getByRole("alert")).toHaveTextContent("blocked the new tab");
    spy.mockRestore();
  });
});

describe("mockLyrics", () => {
  it("fills lines from the track and singer", () => {
    const lines = mockLyricLines(track(1), "Alice");
    expect(lines).toContain("One more time for Alice");
    expect(lines).toContain("Song 1, oh Song 1");
  });

  it("spreads lines over the song and clamps the ends", () => {
    expect(lineIndexAt(8, 0, 80)).toBe(0);
    expect(lineIndexAt(8, 45, 80)).toBe(4);
    expect(lineIndexAt(8, 200, 80)).toBe(7);
    expect(lineIndexAt(0, 10, 80)).toBe(0);
    expect(lineIndexAt(8, 10, 0)).toBe(0);
  });
});

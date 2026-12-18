import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { AdminApp } from "@/components/admin/AdminApp";
import { beforeIdForDown } from "@/components/admin/AdminQueue";
import { isPlaying } from "@/components/host/PlaybackButtons";
import { BOB, item, onStage, snapshot } from "./fixtures";
import {
  fakeConnection,
  resetParty,
  setParty,
  type FakeConnection,
} from "./mockParty";

vi.mock("@/party/PartyProvider", () => import("./mockParty"));

let connection: FakeConnection;
const host = { you: { screen: "admin" as const, isHost: true, tvRole: null } };

beforeEach(() => {
  resetParty();
  connection = fakeConnection();
});

const show = (snap = snapshot(host), over = {}) => {
  setParty({ status: "joined", snapshot: snap, ...over }, connection);
  return render(<AdminApp />);
};

describe("AdminApp", () => {
  it("shows connecting and outdated screens", () => {
    render(<AdminApp />);
    expect(screen.getByTestId("status-connecting")).toBeInTheDocument();
    act(() => setParty({ status: "outdated" }, connection));
    expect(screen.getByTestId("status-outdated")).toBeInTheDocument();
  });

  it("sets the first PIN and becomes host", async () => {
    connection.replies["set-pin"] = {
      ok: true,
      data: { hostToken: "h".repeat(40), expiresAt: 1 },
    };
    show(snapshot({ you: { screen: "admin", tvRole: null } }));
    expect(screen.getByTestId("admin-unlock")).toHaveTextContent(
      "Choose a host PIN"
    );
    const unlock = screen.getByTestId("unlock-button");
    fireEvent.change(screen.getByTestId("pin-input"), {
      target: { value: "24a6" },
    });
    expect(screen.getByTestId("pin-input")).toHaveValue("246");
    expect(unlock).toBeDisabled();
    fireEvent.change(screen.getByTestId("pin-input"), {
      target: { value: "2468" },
    });
    fireEvent.click(unlock);
    await waitFor(() =>
      expect(connection.becomeHost).toHaveBeenCalledWith("h".repeat(40))
    );
    expect(connection.call).toHaveBeenCalledWith("set-pin", { pin: "2468" });
    await waitFor(() =>
      expect(screen.getByTestId("pin-input")).toHaveValue("")
    );
  });

  it("shows a wrong PIN", async () => {
    connection.replies["host-unlock"] = {
      ok: false,
      code: "BAD_PIN",
      message: "Wrong PIN",
    };
    show(
      snapshot({
        you: { screen: "admin", tvRole: null },
        rules: { pinSet: true },
      }),
      {
        notice: "Too many tries",
      }
    );
    expect(screen.getByTestId("error-message")).toHaveTextContent(
      "Too many tries"
    );
    fireEvent.change(screen.getByTestId("pin-input"), {
      target: { value: "1111" },
    });
    fireEvent.click(screen.getByTestId("unlock-button"));
    expect(await screen.findByTestId("pin-error")).toHaveTextContent(
      "Wrong PIN"
    );
    expect(connection.becomeHost).not.toHaveBeenCalled();
  });

  it("runs playback: pause, restart, stop, seek, volume and mute", async () => {
    show(onStage(1, { positionSec: 30 }, host));
    expect(screen.getByTestId("playback-status")).toHaveTextContent("Playing");
    expect(screen.getByTestId("current-song-title")).toHaveTextContent(
      "Song 1 · Alice"
    );
    expect(screen.getByTestId("play-pause-button")).toHaveTextContent("Pause");
    for (const id of [
      "play-pause-button",
      "tv-start-button",
      "restart-song-button",
      "emergency-stop-button",
    ]) {
      fireEvent.click(screen.getByTestId(id));
    }
    const actions = () =>
      connection.act.mock.calls.map(
        ([, p]) => (p as { action?: string }).action
      );
    expect(actions()).toEqual(["pause", "play", "restart", "stop"]);

    const seek = screen.getByTestId("seek-slider");
    expect(seek).toHaveValue("30");
    // Dragging only moves the thumb; letting go (the native change) seeks.
    fireEvent.input(seek, { target: { value: "60" } });
    expect(screen.getByTestId("playback-current-time")).toHaveTextContent(
      "1:00"
    );
    expect(connection.act).toHaveBeenCalledTimes(4);
    fireEvent.change(seek, { target: { value: "60" } });
    expect(connection.act).toHaveBeenLastCalledWith("playback", {
      action: "seek",
      positionSec: 60,
    });
    expect(connection.act).toHaveBeenCalledTimes(5);
    // Until the server's clock moves, the thumb stays where it was let go.
    expect(seek).toHaveValue("60");

    const volume = screen.getByTestId("volume-slider");
    fireEvent.change(volume, { target: { value: "0.5" } });
    expect(connection.act).toHaveBeenLastCalledWith("playback", {
      action: "volume",
      volume: 0.5,
    });
    fireEvent.click(screen.getByTestId("mute-button"));
    expect(connection.act).toHaveBeenLastCalledWith("playback", {
      action: "mute",
      muted: true,
    });
  });

  it("keeps the host's volume while echoes of older changes arrive", async () => {
    const at = (volume: number) =>
      onStage(1, { positionSec: 30 }, { ...host, phase: { volume } });
    let ack: (reply: unknown) => void = () => {};
    connection.act.mockImplementationOnce(
      () => new Promise(resolve => (ack = resolve)) as never
    );
    show(at(1));
    const slider = screen.getByTestId("volume-slider");
    fireEvent.change(slider, { target: { value: "0.5" } });
    act(() => setParty({ status: "joined", snapshot: at(0.8) }, connection));
    expect(slider).toHaveValue("0.5");
    await act(async () => ack({ ok: true, data: null }));
    act(() => setParty({ status: "joined", snapshot: at(0.3) }, connection));
    expect(slider).toHaveValue("0.3");

    connection.replies.playback = {
      ok: false,
      code: "INVALID_PAYLOAD",
      message: "No",
    };
    fireEvent.change(slider, { target: { value: "0.9" } });
    await waitFor(() => expect(slider).toHaveValue("0.3"));
  });

  it("offers Play when paused and shows a refused command", async () => {
    connection.replies.playback = {
      ok: false,
      code: "INVALID_PHASE",
      message: "Nothing to play",
    };
    show(
      onStage(
        1,
        { paused: true },
        { ...host, phase: { muted: true, volume: 0.3 } }
      )
    );
    expect(screen.getByTestId("playback-status")).toHaveTextContent("Paused");
    expect(screen.getByTestId("mute-button")).toHaveAttribute(
      "aria-pressed",
      "true"
    );
    fireEvent.click(screen.getByTestId("play-pause-button"));
    expect(await screen.findByTestId("host-action-error")).toHaveTextContent(
      "Nothing to play"
    );
    expect(connection.act).toHaveBeenCalledWith(
      "playback",
      expect.objectContaining({ action: "play" })
    );
  });

  it("manages the queue", async () => {
    const items = [item(1), item(2, BOB), item(3)];
    show(snapshot({ ...host, queue: { scope: "full", items } }));
    fireEvent.click(screen.getByTestId("admin-tab-queue"));
    const rows = screen.getAllByTestId("admin-queue-item");
    expect(within(rows[0]).getByTestId("move-up-button")).toBeDisabled();
    expect(within(rows[2]).getByTestId("move-down-button")).toBeDisabled();

    fireEvent.click(within(rows[1]).getByTestId("move-up-button"));
    expect(connection.act).toHaveBeenLastCalledWith("move-song", {
      queueItemId: items[1].id,
      beforeId: items[0].id,
    });
    fireEvent.click(within(rows[0]).getByTestId("move-down-button"));
    expect(connection.act).toHaveBeenLastCalledWith("move-song", {
      queueItemId: items[0].id,
      beforeId: items[2].id,
    });

    connection.replies["remove-song"] = {
      ok: false,
      code: "ITEM_NOT_FOUND",
      message: "Already gone",
    };
    fireEvent.click(within(rows[2]).getByTestId("admin-remove-song"));
    expect(await screen.findByTestId("host-action-error")).toHaveTextContent(
      "Already gone"
    );
  });

  it("shows the empty queue and the party status", () => {
    show(snapshot({ ...host, guests: [{ ...BOB, online: false }] }));
    expect(screen.getByTestId("playback-status")).toHaveTextContent(
      "Waiting for songs"
    );
    expect(screen.queryByTestId("seek-slider")).toBeNull();
    fireEvent.click(screen.getByTestId("admin-tab-queue"));
    expect(screen.getByTestId("admin-queue-empty")).toBeInTheDocument();
    fireEvent.click(screen.getByTestId("admin-tab-status"));
    expect(screen.getByTestId("room-code")).toHaveTextContent("KRAZ");
    expect(screen.getByTestId("user-count")).toHaveTextContent("0 of 1");
    expect(screen.getByTestId("queue-count")).toHaveTextContent("0");
  });

  it("links back to the TV screen and the phone page", () => {
    show(snapshot(host));
    expect(screen.getByTestId("admin-open-tv")).toHaveAttribute(
      "href",
      "/tv?room=KRAZ"
    );
    expect(screen.getByTestId("admin-open-phone")).toHaveAttribute("href", "/");
  });

  it("shows the running version and commit from /healthz", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () =>
        Response.json({ ok: true, version: "1.2.3", commit: "abc1234" })
      )
    );
    show();
    fireEvent.click(screen.getByTestId("admin-tab-status"));
    expect(await screen.findByTestId("build-info")).toHaveTextContent(
      "1.2.3 · abc1234"
    );
  });

  it("leaves the version out when /healthz doesn't say", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => {
        throw new Error("offline");
      })
    );
    show();
    fireEvent.click(screen.getByTestId("admin-tab-status"));
    await screen.findByTestId("system-status");
    expect(screen.queryByTestId("build-info")).toBeNull();
  });
});

describe("host helpers", () => {
  it("moves down to before the item two places on, or the end", () => {
    const items = [item(1), item(2), item(3)];
    expect(beforeIdForDown(items, 0)).toBe(items[2].id);
    expect(beforeIdForDown(items, 1)).toBeNull();
  });

  it("only counts a running song as playing", () => {
    expect(isPlaying(onStage(1))).toBe(true);
    expect(isPlaying(onStage(1, { paused: true }))).toBe(false);
    expect(isPlaying(snapshot())).toBe(false);
  });

  it("turns approval on, then approves and rejects requests", () => {
    const { rerender } = show();
    fireEvent.click(screen.getByTestId("admin-tab-queue"));
    expect(screen.queryByTestId("song-request")).toBeNull();
    fireEvent.click(screen.getByTestId("approval-toggle"));
    expect(connection.act).toHaveBeenCalledWith("set-approval", {
      required: true,
    });

    const waiting = snapshot({
      ...host,
      requests: [item(1), item(2, BOB)],
      rules: {
        perSingerLimit: 0,
        comingSoonCount: 3,
        pinSet: true,
        approvalRequired: true,
        videoFallback: "unavailable",
        videoCacheBytes: 0,
        videoCacheSongs: 5,
        keylessSearch: "unavailable",
        forceYtdlp: "unavailable",
        autoplay: true,
        autoDj: true,
      },
    });
    act(() => setParty({ status: "joined", snapshot: waiting }, connection));
    rerender(<AdminApp />);
    expect(screen.getByTestId("approval-toggle")).toBeChecked();
    const rows = screen.getAllByTestId("song-request");
    expect(rows[1]).toHaveTextContent("Bob");
    fireEvent.click(within(rows[0]).getByTestId("approve-song-button"));
    expect(connection.act).toHaveBeenCalledWith("approve-song", {
      queueItemId: item(1).id,
    });
    fireEvent.click(within(rows[1]).getByTestId("reject-song-button"));
    expect(connection.act).toHaveBeenCalledWith("remove-song", {
      queueItemId: item(2).id,
    });
  });
});

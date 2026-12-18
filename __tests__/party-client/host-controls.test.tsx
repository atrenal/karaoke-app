// Host queue controls and party settings (#94-#105): drag and play next, the
// gap between songs, the guest list, ending the party, and the TV's host panel.
import { fireEvent, render, screen, within } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { AdminApp } from "@/components/admin/AdminApp";
import { secondChoices } from "@/components/admin/PartySettings";
import { TvHostPanel } from "@/components/tv/TvHostPanel";
import { beforeIdForMove, dropIndex } from "@/components/admin/useDragReorder";
import { BOB, NOW, item, onStage, snapshot } from "./fixtures";
import {
  fakeConnection,
  resetParty,
  setParty,
  type FakeConnection,
} from "./mockParty";

vi.mock("@/party/PartyProvider", () => import("./mockParty"));

let connection: FakeConnection;
const host = { you: { screen: "admin" as const, isHost: true, tvRole: null } };
const items = [item(1), item(2, BOB), item(3)];

beforeEach(() => {
  resetParty();
  connection = fakeConnection();
});

function showAdmin(over = {}, tab = "queue") {
  setParty(
    {
      status: "joined",
      snapshot: snapshot({
        ...host,
        queue: { scope: "full", items },
        ...over,
      }),
    },
    connection
  );
  render(<AdminApp />);
  fireEvent.click(screen.getByTestId(`admin-tab-${tab}`));
}

describe("reordering helpers", () => {
  it("finds where a dragged row lands", () => {
    const mids = [10, 30, 50, 70];
    expect(dropIndex(mids, 0, 5)).toBe(0);
    expect(dropIndex(mids, 0, 55)).toBe(2);
    expect(dropIndex(mids, 3, 25)).toBe(1);
    expect(dropIndex(mids, 1, 100)).toBe(3);
  });

  it("turns a move into the beforeId move-song takes", () => {
    expect(beforeIdForMove(items, 2, 0)).toBe(items[0].id);
    expect(beforeIdForMove(items, 0, 1)).toBe(items[2].id);
    expect(beforeIdForMove(items, 0, 2)).toBeNull();
  });
});

describe("host queue", () => {
  it("plays a song next", () => {
    showAdmin();
    const rows = screen.getAllByTestId("admin-queue-item");
    expect(within(rows[0]).getByTestId("play-next-button")).toBeDisabled();
    fireEvent.click(within(rows[2]).getByTestId("play-next-button"));
    expect(connection.act).toHaveBeenLastCalledWith("move-song", {
      queueItemId: items[2].id,
      beforeId: items[0].id,
    });
  });

  it("drags a row to a new place", () => {
    showAdmin();
    const rows = screen.getAllByTestId("admin-queue-item");
    rows.forEach((row, i) => {
      row.getBoundingClientRect = () =>
        ({ top: i * 40, height: 40 }) as DOMRect;
    });
    const handle = within(rows[0]).getByTestId("drag-handle");
    fireEvent.pointerDown(handle, { pointerId: 1, clientY: 20 });
    fireEvent.pointerMove(handle, { pointerId: 1, clientY: 110 });
    expect(rows[0].className).toContain("opacity-40");
    expect(rows[2].className).toContain("border-b-4");
    fireEvent.pointerUp(handle, { pointerId: 1 });
    expect(connection.act).toHaveBeenLastCalledWith("move-song", {
      queueItemId: items[0].id,
      beforeId: null,
    });
  });

  it("does nothing when a row is dropped where it was", () => {
    showAdmin();
    const handle = screen.getAllByTestId("drag-handle")[1];
    fireEvent.pointerDown(handle, { pointerId: 1 });
    fireEvent.pointerUp(handle, { pointerId: 1 });
    fireEvent.pointerDown(handle, { pointerId: 1 });
    fireEvent.pointerCancel(handle, { pointerId: 1 });
    expect(connection.act).not.toHaveBeenCalled();
  });
});

describe("party tab", () => {
  it("lists guests with their waiting songs and the song limit", () => {
    showAdmin({ rules: { perSingerLimit: 0 } }, "status");
    expect(screen.getByTestId("per-singer-limit")).toHaveTextContent(
      "No limit"
    );
    const rows = screen.getAllByTestId("guest-row");
    expect(rows[0]).toHaveTextContent("Alice2 songs waiting");
    expect(rows[1]).toHaveTextContent("Bob1 song waiting");
  });

  it("says when nobody has joined", () => {
    showAdmin({ guests: [] }, "status");
    expect(screen.getByTestId("guest-list-empty")).toBeInTheDocument();
  });

  it("sets the gap between songs", () => {
    showAdmin({}, "status");
    fireEvent.change(screen.getByTestId("bumper-seconds"), {
      target: { value: "0" },
    });
    expect(connection.act).toHaveBeenLastCalledWith("set-durations", {
      bumperMs: 0,
      scoreMs: 8000,
    });
    fireEvent.change(screen.getByTestId("score-seconds"), {
      target: { value: "3" },
    });
    expect(connection.act).toHaveBeenLastCalledWith("set-durations", {
      bumperMs: 5000,
      scoreMs: 3000,
    });
    fireEvent.click(screen.getByTestId("song-gap-reset"));
    expect(connection.act).toHaveBeenLastCalledWith("set-durations", {
      bumperMs: null,
      scoreMs: null,
    });
  });

  it("turns autoplay off and on", () => {
    showAdmin({}, "status");
    const toggle = screen.getByTestId("autoplay-toggle");
    expect(toggle).toBeChecked();
    fireEvent.click(toggle);
    expect(connection.act).toHaveBeenLastCalledWith("set-autoplay", {
      on: false,
    });
  });

  it("turns the Party DJ off", () => {
    showAdmin({}, "status");
    const toggle = screen.getByTestId("auto-dj-toggle");
    expect(toggle).toBeChecked();
    fireEvent.click(toggle);
    expect(connection.act).toHaveBeenLastCalledWith("set-auto-dj", {
      on: false,
    });
  });

  it("offers the current gap even when it isn't a usual choice", () => {
    expect(secondChoices(2_000)).toContain(2);
    expect(secondChoices(60_000)).toContain(60);
  });

  it("caps an env length over the maximum when the other one changes", () => {
    showAdmin({ durations: { bumperMs: 60_000, scoreMs: 8000 } }, "status");
    expect(screen.getByTestId("bumper-seconds")).toHaveValue("60");
    fireEvent.change(screen.getByTestId("score-seconds"), {
      target: { value: "3" },
    });
    expect(connection.act).toHaveBeenLastCalledWith("set-durations", {
      bumperMs: 30_000,
      scoreMs: 3000,
    });
  });

  it("ends the party only after the confirm step", async () => {
    connection.replies["end-party"] = { ok: true, data: { roomCode: "WXYZ" } };
    showAdmin({}, "status");
    fireEvent.click(screen.getByTestId("end-party-button"));
    expect(connection.act).not.toHaveBeenCalled();
    fireEvent.click(screen.getByTestId("new-room-code"));
    fireEvent.click(screen.getByTestId("confirm-end-party"));
    expect(connection.act).toHaveBeenLastCalledWith("end-party", {
      newRoomCode: false,
    });
    expect(await screen.findByTestId("end-party-result")).toHaveTextContent(
      "WXYZ"
    );
  });

  it("shows why ending the party failed", async () => {
    connection.replies["end-party"] = {
      ok: false,
      code: "INVALID_PAYLOAD",
      message: "ROOM_CODE pins it",
    };
    showAdmin({}, "status");
    fireEvent.click(screen.getByTestId("end-party-button"));
    fireEvent.click(screen.getByTestId("confirm-end-party"));
    expect(await screen.findByTestId("end-party-result")).toHaveTextContent(
      "ROOM_CODE pins it"
    );
  });
});

describe("TV host panel", () => {
  it("has the admin scrubber, queue and gap controls", () => {
    const snap = {
      ...onStage(1, { positionSec: 10 }),
      you: { ...host.you, screen: "tv" as const, tvRole: "main" as const },
      queue: { scope: "full" as const, items },
    };
    render(
      <TvHostPanel
        connection={connection as never}
        snapshot={snap}
        serverNow={NOW}
        onClose={() => {}}
      />
    );
    expect(screen.getByTestId("seek-slider")).toHaveValue("10");
    expect(screen.getAllByTestId("admin-queue-item")).toHaveLength(3);
    expect(screen.getByTestId("song-gap")).toBeInTheDocument();
  });
});

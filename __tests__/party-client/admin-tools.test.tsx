// Host tools: announcements, last call, removing a guest, the no-PIN unlock, and
// what a removed TV or phone shows.
import { act, fireEvent, render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { AdminApp } from "@/components/admin/AdminApp";
import { PhoneApp } from "@/components/phone/PhoneApp";
import { TvApp } from "@/components/tv/TvApp";
import { ALICE, BOB, NOW, snapshot } from "./fixtures";
import {
  fakeConnection,
  resetParty,
  setParty,
  type FakeConnection,
} from "./mockParty";

vi.mock("@/party/PartyProvider", () => import("./mockParty"));

let connection: FakeConnection;
const host = { screen: "admin" as const, isHost: true, tvRole: null };

beforeEach(() => {
  resetParty();
  connection = fakeConnection();
});

type Over = Parameters<typeof snapshot>[0];

function showParty(over: Over = {}) {
  setParty(
    { status: "joined", snapshot: snapshot({ you: host, ...over }) },
    connection
  );
  render(<AdminApp />);
  fireEvent.click(screen.getByTestId("admin-tab-status"));
}

describe("party tools on /admin", () => {
  it("announces typed text and quick messages, and takes one down", () => {
    showParty({ announcement: { text: "Hi", until: NOW + 5000 } });
    fireEvent.change(screen.getByTestId("announce-input"), {
      target: { value: " Cake time " },
    });
    fireEvent.click(screen.getByTestId("announce-button"));
    expect(connection.act).toHaveBeenCalledWith("announce", {
      text: "Cake time",
    });
    fireEvent.click(screen.getAllByTestId("announce-quick")[0]);
    expect(connection.act).toHaveBeenCalledWith("announce", {
      text: "🍕 Food's here!",
    });
    fireEvent.click(screen.getByTestId("announce-clear"));
    expect(connection.act).toHaveBeenCalledWith("announce", { text: "" });
  });

  it("closes the queue for last call", () => {
    showParty();
    fireEvent.click(screen.getByTestId("queue-lock-toggle"));
    expect(connection.act).toHaveBeenCalledWith("set-queue-locked", {
      locked: true,
    });
  });

  it("removes a guest after a second tap, never yourself", () => {
    showParty({ you: { ...host, screen: "phone", guestId: ALICE.id } });
    const buttons = screen.getAllByTestId("guest-kick");
    expect(buttons).toHaveLength(1);
    fireEvent.click(buttons[0]);
    fireEvent.click(buttons[0]);
    expect(connection.act).toHaveBeenCalledWith("kick-guest", {
      guestId: BOB.id,
    });
  });
});

describe("unlock with the PIN off", () => {
  it("is one button that sends no PIN", async () => {
    setParty(
      {
        status: "joined",
        snapshot: snapshot({
          you: { ...host, isHost: false },
          rules: { pinSet: true, pinRequired: false },
        }),
      },
      connection
    );
    render(<AdminApp />);
    expect(screen.queryByTestId("pin-input")).toBeNull();
    connection.replies["host-unlock"] = {
      ok: true,
      data: { hostToken: "t".repeat(32), expiresAt: NOW + 1000 },
    };
    await act(async () => {
      fireEvent.click(screen.getByTestId("unlock-button"));
    });
    expect(connection.call).toHaveBeenCalledWith("host-unlock", {});
    expect(connection.becomeHost).toHaveBeenCalledWith("t".repeat(32));
  });
});

describe("on the TV", () => {
  it("shows the host's announcement", () => {
    setParty(
      {
        status: "joined",
        snapshot: snapshot({
          announcement: { text: "Pizza!", until: NOW + 5000 },
        }),
      },
      connection
    );
    render(<TvApp />);
    expect(screen.getByTestId("tv-announcement")).toHaveTextContent("Pizza!");
  });

  it("shows its number large when the host asks", () => {
    vi.useFakeTimers();
    try {
      setParty({ status: "joined", snapshot: snapshot() }, connection);
      render(<TvApp />);
      act(() => connection.identify.receive({ number: 3 }));
      expect(screen.getByTestId("tv-identify-overlay")).toHaveTextContent(
        "TV 3"
      );
      act(() => vi.advanceTimersByTime(6000));
      expect(screen.queryByTestId("tv-identify-overlay")).toBeNull();
    } finally {
      vi.useRealTimers();
    }
  });

  it("says when the host disconnected it, and reconnects on request", () => {
    setParty({ status: "removed", snapshot: null }, connection);
    render(<TvApp />);
    expect(screen.getByTestId("status-tv-removed")).toBeInTheDocument();
    fireEvent.click(screen.getByTestId("tv-reconnect"));
    expect(connection.rejoin).toHaveBeenCalled();
  });
});

describe("on a phone", () => {
  it("says when the host removed the guest", () => {
    setParty({ status: "removed", snapshot: null }, connection);
    render(<PhoneApp />);
    expect(screen.getByTestId("status-removed")).toBeInTheDocument();
    fireEvent.click(screen.getByTestId("start-over-button"));
    expect(connection.startOver).toHaveBeenCalled();
  });

  it("shows last call while the queue is closed", () => {
    setParty(
      {
        status: "joined",
        snapshot: snapshot({
          you: {
            screen: "phone",
            guestId: ALICE.id,
            isHost: false,
            tvRole: null,
          },
          queue: {
            scope: "guest",
            upcoming: [],
            mine: [],
            later: [],
            total: 0,
          },
          rules: { queueLocked: true },
        }),
      },
      connection
    );
    render(<PhoneApp />);
    expect(screen.getByTestId("queue-locked-banner")).toBeInTheDocument();
  });
});

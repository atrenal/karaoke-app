import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { AdminApp } from "@/components/admin/AdminApp";
import { TvApp } from "@/components/tv/TvApp";
import { snapshot } from "./fixtures";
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
  window.history.replaceState(null, "", "/tv");
});

describe("TV and admin setup without a room code", () => {
  it("asks the TV for the room code and joins with it", () => {
    setParty({ status: "needs-setup", setupError: "Wrong code" }, connection);
    render(<TvApp />);
    expect(screen.getByTestId("screen-setup")).toHaveTextContent("Open the TV");
    expect(screen.getByTestId("setup-error")).toHaveTextContent("Wrong code");
    const join = screen.getByTestId("room-code-button");
    fireEvent.change(screen.getByTestId("room-code-input"), {
      target: { value: "kr" },
    });
    expect(join).toBeDisabled();
    fireEvent.change(screen.getByTestId("room-code-input"), {
      target: { value: "kraz" },
    });
    fireEvent.click(join);
    expect(connection.enterRoomCode).toHaveBeenCalledWith("KRAZ");
  });

  it("offers the host PIN instead, and switches to choosing one when none is set", async () => {
    connection.replies["host-unlock"] = {
      ok: false,
      code: "PIN_NOT_SET",
      message: "No host PIN has been set yet",
    };
    setParty({ status: "needs-setup" }, connection);
    render(<AdminApp />);
    expect(screen.getByTestId("screen-setup")).toHaveTextContent(
      "Open host controls"
    );
    expect(screen.getByTestId("host-unlock")).toHaveTextContent(
      "Enter the host PIN"
    );
    fireEvent.change(screen.getByTestId("pin-input"), {
      target: { value: "2468" },
    });
    fireEvent.click(screen.getByTestId("unlock-button"));
    await waitFor(() =>
      expect(screen.getByTestId("host-unlock")).toHaveTextContent(
        "Choose a host PIN"
      )
    );
    expect(screen.getByTestId("pin-error")).toHaveTextContent(
      "No host PIN yet"
    );
    expect(connection.call).toHaveBeenCalledWith("host-unlock", {
      pin: "2468",
    });

    connection.replies["set-pin"] = {
      ok: false,
      code: "PIN_ALREADY_SET",
      message: "Enter the current PIN to change it",
    };
    fireEvent.click(screen.getByTestId("unlock-button"));
    await waitFor(() =>
      expect(screen.getByTestId("host-unlock")).toHaveTextContent(
        "Enter the host PIN"
      )
    );
  });

  it("puts the room code in the address once joined", () => {
    setParty(
      { status: "joined", snapshot: snapshot({ roomCode: "KRAZ" }) },
      connection
    );
    render(<TvApp />);
    expect(window.location.search).toBe("?room=KRAZ");
    act(() =>
      setParty(
        { status: "joined", snapshot: snapshot({ roomCode: "KRAZ" }) },
        connection
      )
    );
    expect(window.location.search).toBe("?room=KRAZ");
  });
});

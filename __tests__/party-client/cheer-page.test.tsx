import { act, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { CHEER_EMOJIS, CHEER_RULES } from "@karaoke/shared";
import { PhoneApp } from "@/components/phone/PhoneApp";
import { ALICE, BOB, onStage, snapshot } from "./fixtures";
import {
  fakeConnection,
  resetParty,
  setParty,
  type FakeConnection,
} from "./mockParty";

vi.mock("@/party/PartyProvider", () => import("./mockParty"));

const guestView = {
  scope: "guest",
  upcoming: [],
  mine: [],
  later: [],
  total: 0,
};
const asGuest = (guestId: string) =>
  ({
    you: { guestId, screen: "phone", tvRole: null },
    queue: guestView,
  }) as never;

let connection: FakeConnection;
beforeEach(() => {
  resetParty();
  connection = fakeConnection();
});
afterEach(() => {
  vi.useRealTimers();
});

function openPage(guestId = BOB.id) {
  setParty(
    { status: "joined", snapshot: onStage(1, {}, asGuest(guestId)) },
    connection
  );
  render(<PhoneApp />);
  fireEvent.click(screen.getByTestId("cheer-page-open"));
}

describe("phone cheer page", () => {
  it("shows six big buttons for the singer and sends taps in batches", () => {
    vi.useFakeTimers();
    openPage();
    expect(screen.getByTestId("cheer-page")).toHaveTextContent(
      `${ALICE.avatarEmoji} ${ALICE.name}`
    );
    const buttons = screen.getAllByTestId("cheer-page-button");
    expect(buttons.map(b => b.textContent)).toEqual([...CHEER_EMOJIS]);
    fireEvent.click(buttons[0]);
    fireEvent.click(buttons[0]);
    act(() => vi.advanceTimersByTime(CHEER_RULES.batchIntervalMs));
    expect(connection.cheer).toHaveBeenCalledWith({ [CHEER_EMOJIS[0]]: 2 });
  });

  it("tells the singer they're on, and Done closes it", () => {
    openPage(ALICE.id);
    expect(screen.getByTestId("cheer-page")).toHaveTextContent("You're on!");
    fireEvent.click(screen.getByTestId("cheer-page-close"));
    expect(screen.queryByTestId("cheer-page")).toBeNull();
    expect(screen.getByTestId("cheer-pad")).toBeInTheDocument();
  });

  it("closes when the song ends and stays closed for the next song", () => {
    openPage();
    act(() =>
      setParty({ status: "joined", snapshot: snapshot(asGuest(BOB.id)) })
    );
    expect(screen.queryByTestId("cheer-page")).toBeNull();
    act(() =>
      setParty({
        status: "joined",
        snapshot: onStage(2, {}, asGuest(BOB.id)),
      })
    );
    expect(screen.getByTestId("cheer-pad")).toBeInTheDocument();
    expect(screen.queryByTestId("cheer-page")).toBeNull();
  });

  it("closes on Escape", () => {
    openPage();
    fireEvent.keyDown(window, { key: "Escape" });
    expect(screen.queryByTestId("cheer-page")).toBeNull();
  });
});

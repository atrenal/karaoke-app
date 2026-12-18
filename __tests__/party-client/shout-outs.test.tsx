import { act, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  CHEER_EMOJIS,
  SHOUT_OUTS,
  SHOUT_OUT_LABELS,
  type RoomSnapshot,
} from "@karaoke/shared";
import { SHOUT_REST_MS } from "@/components/phone/ShoutOutButtons";
import { PhoneApp } from "@/components/phone/PhoneApp";
import {
  MAX_BUBBLES,
  bubbleFor,
  placeBubble,
} from "@/components/tv/ShoutOutLayer";
import { TvApp } from "@/components/tv/TvApp";
import { COMBO_GAP_MS, comboLabel } from "@/party/useCombo";
import { ALICE, BOB, onStage } from "./fixtures";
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

function phone(guestId = BOB.id) {
  setParty(
    { status: "joined", snapshot: onStage(1, {}, asGuest(guestId)) },
    connection
  );
  return render(<PhoneApp />);
}

describe("shout-outs on the phone", () => {
  it("sends one, says so, and rests the buttons for a moment", () => {
    vi.useFakeTimers();
    phone();
    const buttons = screen.getAllByTestId("shout-out-button");
    expect(buttons).toHaveLength(SHOUT_OUTS.length);
    fireEvent.click(buttons[0]);
    expect(connection.shoutOut).toHaveBeenCalledWith(SHOUT_OUTS[0]);
    expect(buttons[0]).toHaveTextContent("Sent to the TV!");
    expect(buttons[1]).toBeDisabled();
    act(() => vi.advanceTimersByTime(SHOUT_REST_MS));
    expect(buttons[1]).toBeEnabled();
    expect(buttons[0]).toHaveTextContent(SHOUT_OUT_LABELS[SHOUT_OUTS[0]].text);
  });

  it("are on the cheer page too", () => {
    phone();
    fireEvent.click(screen.getByTestId("cheer-page-open"));
    const page = screen.getByTestId("cheer-page");
    fireEvent.click(page.querySelectorAll("[data-testid=shout-out-button]")[2]);
    expect(connection.shoutOut).toHaveBeenCalledWith(SHOUT_OUTS[2]);
  });

  it("aren't offered to the singer", () => {
    phone(ALICE.id);
    expect(screen.queryByTestId("shout-outs")).toBeNull();
  });
});

describe("tap combo", () => {
  it("labels a streak from five taps and cheers it louder as it grows", () => {
    expect([1, 4].map(comboLabel)).toEqual([null, null]);
    expect(comboLabel(5)).toBe("×5 combo");
    expect(comboLabel(10)).toBe("×10 On fire!");
    expect(comboLabel(25)).toBe("×25 Unstoppable!");
    expect(comboLabel(50)).toBe("×50 LEGENDARY!");
  });

  it("builds with fast taps and ends after a pause", () => {
    vi.useFakeTimers();
    phone();
    const fire = screen.getAllByTestId("cheer-button")[0];
    for (let i = 0; i < 4; i++) fireEvent.click(fire);
    expect(screen.queryByTestId("cheer-combo")).toBeNull();
    fireEvent.click(fire);
    expect(screen.getByTestId("cheer-combo")).toHaveTextContent("×5 combo");
    act(() => vi.advanceTimersByTime(COMBO_GAP_MS));
    expect(screen.queryByTestId("cheer-combo")).toBeNull();
  });

  it("offers twelve cheer emojis", () => {
    phone();
    expect(
      screen.getAllByTestId("cheer-button").map(b => b.textContent)
    ).toEqual([...CHEER_EMOJIS]);
    expect(CHEER_EMOJIS).toHaveLength(12);
  });
});

describe("shout-outs on the TV", () => {
  const tvSnapshot = (): RoomSnapshot =>
    onStage(1, {}, {
      you: { guestId: null, screen: "tv", tvRole: "main" },
    } as never);

  it("pops each one up in a side column with the guest's name", () => {
    setParty({ status: "joined", snapshot: tvSnapshot() }, connection);
    render(<TvApp />);
    act(() =>
      connection.shoutOuts.receive({
        seq: 1,
        shout: "legend",
        guestId: BOB.id,
      })
    );
    const bubble = screen.getByTestId("tv-shout-out");
    expect(bubble).toHaveTextContent("Legend!");
    expect(bubble).toHaveTextContent(BOB.name);
    // jsdom has no AnimationEvent, so React listens for the webkit name.
    fireEvent(bubble, new Event("webkitAnimationEnd", { bubbles: true }));
    expect(screen.queryByTestId("tv-shout-out")).toBeNull();
  });

  it("keeps the newest few, names a guest who left Someone, and alternates sides", () => {
    setParty({ status: "joined", snapshot: tvSnapshot() }, connection);
    render(<TvApp />);
    act(() => {
      for (let seq = 1; seq <= MAX_BUBBLES + 2; seq++) {
        connection.shoutOuts.receive({ seq, shout: "encore", guestId: BOB.id });
      }
    });
    expect(screen.getAllByTestId("tv-shout-out")).toHaveLength(MAX_BUBBLES);
    const gone = bubbleFor(
      { seq: 3, shout: "louder", guestId: "g_gone00001" },
      tvSnapshot(),
      () => 0.5
    );
    expect(gone).toMatchObject({ from: "Someone", side: "right", top: 36 });
    expect(placeBubble(2, () => 0)).toEqual({
      side: "left",
      top: 20,
      tilt: -5,
    });
  });
});

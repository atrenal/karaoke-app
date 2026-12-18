import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { HostSession, TvScreen } from "@karaoke/shared";
import { AdminApp } from "@/components/admin/AdminApp";
import { deviceLabel } from "@/components/host/HostAccess";
import { snapshot } from "./fixtures";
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

type Extra = Partial<Parameters<typeof snapshot>[0]>;

const show = (tab: string, tvs: TvScreen[], extra: Extra = {}) => {
  setParty(
    { status: "joined", snapshot: snapshot({ you: host, tvs, ...extra }) },
    connection
  );
  render(<AdminApp />);
  fireEvent.click(screen.getByTestId(`admin-tab-${tab}`));
};

const TWO_TVS: TvScreen[] = [
  { id: "tv_main0001", number: 1, role: "main", you: false },
  { id: "tv_side0001", number: 2, role: "mirror", you: false },
];

const device = (over: Partial<HostSession>): HostSession => ({
  id: "host_aaaaaaaaaaaa",
  guestName: null,
  screens: ["admin"],
  tvNumbers: [],
  you: false,
  ...over,
});

describe("TV screens on /admin", () => {
  it("says when no TV is connected", () => {
    show("screens", []);
    expect(screen.getByTestId("tv-screens-empty")).toBeInTheDocument();
  });

  it("lists the TVs and moves the sound to a mirror", async () => {
    show("screens", TWO_TVS);
    const rows = screen.getAllByTestId("tv-row");
    expect(rows.map(r => r.textContent)).toEqual([
      "📺TV 1🔊 Plays the soundShow numberDisconnect",
      "📺TV 2MutedPlay sound hereShow numberDisconnect",
    ]);
    connection.replies["tv-claim"] = {
      ok: false,
      code: "TV_NOT_FOUND",
      message: "That TV isn't connected any more",
    };
    fireEvent.click(screen.getByTestId("tv-make-main"));
    expect(connection.act).toHaveBeenCalledWith("tv-claim", {
      tvId: "tv_side0001",
    });
    await waitFor(() =>
      expect(screen.getByRole("alert")).toHaveTextContent("isn't connected")
    );
  });

  it("shows a TV's number on it, and disconnects one after a second tap", () => {
    show("screens", TWO_TVS);
    fireEvent.click(screen.getAllByTestId("tv-identify")[1]);
    expect(connection.act).toHaveBeenCalledWith("identify-tv", {
      tvId: "tv_side0001",
    });
    const kick = screen.getAllByTestId("tv-kick")[0];
    fireEvent.click(kick);
    expect(connection.act).not.toHaveBeenCalledWith("kick-tv", {
      tvId: "tv_main0001",
    });
    expect(kick).toHaveTextContent("Tap to disconnect");
    fireEvent.click(kick);
    expect(connection.act).toHaveBeenCalledWith("kick-tv", {
      tvId: "tv_main0001",
    });
  });

  it("never offers to disconnect the screen you're on", () => {
    show("screens", [{ ...TWO_TVS[0], you: true }]);
    expect(screen.queryByTestId("tv-kick")).toBeNull();
  });

  it("picks the sound TV from the playback tab when there are two", () => {
    show("playback", TWO_TVS);
    fireEvent.change(screen.getByTestId("sound-tv-select"), {
      target: { value: "tv_side0001" },
    });
    expect(connection.act).toHaveBeenCalledWith("tv-claim", {
      tvId: "tv_side0001",
    });
  });

  it("has no sound picker with one TV", () => {
    show("playback", [TWO_TVS[0]]);
    expect(screen.queryByTestId("sound-picker")).toBeNull();
  });
});

describe("Hosts on /admin", () => {
  it("names devices by their screens", () => {
    expect(
      deviceLabel(device({ screens: ["phone"], guestName: "Alice" }))
    ).toBe("Alice's phone");
    expect(
      deviceLabel(device({ screens: ["admin", "tv"], tvNumbers: [2] }))
    ).toBe("Host page + TV 2");
    expect(deviceLabel(device({ screens: ["tv"] }))).toBe("TV");
  });

  it("removes another host, or every other host, after a second tap", () => {
    show("screens", [], {
      hosts: [
        device({ id: "host_mine00000000", you: true }),
        device({ id: "host_other0000000", screens: ["tv"], tvNumbers: [1] }),
      ],
    });
    expect(screen.getAllByTestId("host-row")).toHaveLength(2);
    expect(screen.getAllByTestId("host-revoke")).toHaveLength(1);
    const revoke = screen.getByTestId("host-revoke");
    fireEvent.click(revoke);
    fireEvent.click(revoke);
    expect(connection.act).toHaveBeenCalledWith("revoke-host", {
      hostId: "host_other0000000",
    });
    const all = screen.getByTestId("host-revoke-all");
    fireEvent.click(all);
    fireEvent.click(all);
    expect(connection.act).toHaveBeenCalledWith("revoke-host", {
      hostId: null,
    });
  });

  it("turns the PIN off and on, once a PIN is set", () => {
    show("screens", [], { rules: { pinSet: true, pinRequired: true } });
    const toggle = screen.getByTestId("pin-required-toggle");
    expect(toggle).toBeChecked();
    fireEvent.click(toggle);
    expect(connection.act).not.toHaveBeenCalled();
    expect(screen.getByTestId("pin-off-confirm")).toHaveTextContent(
      "Anyone on this Wi-Fi"
    );
    fireEvent.click(screen.getByTestId("pin-off-yes"));
    expect(connection.act).toHaveBeenCalledWith("set-pin-required", {
      required: false,
    });
  });

  it("turns the PIN back on without asking", () => {
    show("screens", [], { rules: { pinSet: true, pinRequired: false } });
    fireEvent.click(screen.getByTestId("pin-required-toggle"));
    expect(connection.act).toHaveBeenCalledWith("set-pin-required", {
      required: true,
    });
  });

  it("can sign out other hosts even when none is connected", () => {
    show("screens", [], { hosts: [device({ you: true })] });
    const all = screen.getByTestId("host-revoke-all");
    fireEvent.click(all);
    fireEvent.click(all);
    expect(connection.act).toHaveBeenCalledWith("revoke-host", {
      hostId: null,
    });
  });

  it("has no PIN switch before a PIN is set", () => {
    show("screens", []);
    expect(screen.queryByTestId("pin-required-toggle")).toBeNull();
  });
});

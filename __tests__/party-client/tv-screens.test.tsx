import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { AdminApp } from "@/components/admin/AdminApp";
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

const showParty = (tvs: ReturnType<typeof snapshot>["tvs"]) => {
  setParty(
    { status: "joined", snapshot: snapshot({ you: host, tvs }) },
    connection
  );
  render(<AdminApp />);
  fireEvent.click(screen.getByTestId("admin-tab-status"));
};

describe("TV screens on /admin", () => {
  it("says when no TV is connected", () => {
    showParty([]);
    expect(screen.getByTestId("tv-screens-empty")).toBeInTheDocument();
  });

  it("lists the TVs and makes a mirror main", async () => {
    showParty([
      { id: "tv_main0001", number: 1, role: "main", you: false },
      { id: "tv_side0001", number: 2, role: "mirror", you: false },
    ]);
    const rows = screen.getAllByTestId("tv-row");
    expect(rows.map(r => r.textContent)).toEqual([
      "📺TV 1Main, with sound",
      "📺TV 2Mirror (muted)Make main",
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
});

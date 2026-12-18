import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { PlaybackButtons } from "@/components/host/PlaybackButtons";
import { PhoneApp } from "@/components/phone/PhoneApp";
import type { PartyConnection } from "@/party/connection";
import { BOB, onStage } from "./fixtures";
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

const vote = (votes: number) => ({
  queueItemId: "q_item000001",
  votes,
  needed: 2,
  youVoted: false,
});
const hostView = (votes: number | null) =>
  onStage(1, {}, {
    you: { isHost: true, screen: "admin", tvRole: null },
    skipVote: votes === null ? null : vote(votes),
  } as never);
const buttons = (votes: number | null) => (
  <PlaybackButtons
    connection={connection as unknown as PartyConnection}
    snapshot={hostView(votes)}
  />
);

describe("host agrees to a skip vote", () => {
  it("shows the vote count and agrees with one tap", async () => {
    render(buttons(1));
    expect(screen.getByTestId("host-skip-vote-count")).toHaveTextContent(
      "1 guest wants to skip (1 of 2 votes)"
    );
    fireEvent.click(screen.getByTestId("agree-skip-button"));
    await waitFor(() =>
      expect(connection.act).toHaveBeenCalledWith("vote-skip", {
        queueItemId: "q_item000001",
      })
    );
    expect(screen.getByTestId("agree-skip-button")).toBeDisabled();
  });

  it("says when the server refuses", async () => {
    connection.replies["vote-skip"] = {
      ok: false,
      code: "VOTING_CLOSED",
      message: "Voting is over for that song",
    };
    render(buttons(3));
    expect(screen.getByTestId("host-skip-vote-count")).toHaveTextContent(
      "3 guests want"
    );
    fireEvent.click(screen.getByTestId("agree-skip-button"));
    expect(await screen.findByTestId("host-action-error")).toHaveTextContent(
      "Voting is over"
    );
    expect(screen.getByTestId("agree-skip-button")).toBeEnabled();
  });

  it("stays hidden until a guest votes", () => {
    const { rerender } = render(buttons(null));
    expect(screen.queryByTestId("host-skip-vote")).toBeNull();
    rerender(buttons(0));
    expect(screen.queryByTestId("host-skip-vote")).toBeNull();
  });

  it("tells a host phone its vote skips now", () => {
    setParty(
      {
        status: "joined",
        snapshot: onStage(1, {}, {
          you: { guestId: BOB.id, screen: "phone", tvRole: null, isHost: true },
          queue: {
            scope: "guest",
            upcoming: [],
            mine: [],
            later: [],
            total: 0,
          },
          skipVote: vote(0),
        } as never),
      },
      connection
    );
    render(<PhoneApp />);
    fireEvent.click(screen.getByTestId("queue-tab"));
    expect(screen.getByTestId("vote-skip-button")).toHaveTextContent(
      "Skip now (host)"
    );
  });
});

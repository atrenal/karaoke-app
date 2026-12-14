import { act, fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import type { HistoryEntry } from "@karaoke/shared";
import { QueueHistory } from "@/components/admin/QueueHistory";
import { fetchPartyHistory } from "@/party/catalog";
import { BOB, NOW, item, snapshot } from "./fixtures";
import { fakeConnection } from "./mockParty";

const sung = (n: number, over: Partial<HistoryEntry> = {}): HistoryEntry => {
  const { id, track, guestId, singer } = item(n, BOB);
  return {
    queueItemId: id,
    track,
    guestId,
    singer,
    endedAt: NOW - n,
    status: "completed",
    rating: { grade: "A", score: 91, message: "Great" },
    cheers: 3,
    ...over,
  };
};

describe("QueueHistory", () => {
  it("lists finished songs and puts one back in the queue, or next", async () => {
    const connection = fakeConnection();
    const load = vi.fn(async () => ({
      entries: [sung(1), sung(2, { status: "host-skipped", rating: null })],
    }));
    const view = render(
      <QueueHistory
        connection={connection as never}
        snapshot={snapshot({ scoresVersion: 1 })}
        load={load}
      />
    );
    await act(async () => {});
    const rows = screen.getAllByTestId("history-row");
    expect(rows[0]).toHaveTextContent("Bob · A 91");
    expect(rows[1]).toHaveTextContent("skipped");

    await act(async () =>
      fireEvent.click(screen.getAllByTestId("requeue-button")[0])
    );
    expect(connection.act).toHaveBeenLastCalledWith("requeue-song", {
      queueItemId: "q_item000001",
      next: false,
    });
    expect(screen.getByRole("status")).toHaveTextContent("back in the queue");
    connection.replies["requeue-song"] = {
      ok: false,
      code: "NOT_JOINED",
      message: "Bob isn't at this party any more",
    } as never;
    await act(async () =>
      fireEvent.click(screen.getAllByTestId("requeue-next-button")[1])
    );
    expect(connection.act).toHaveBeenLastCalledWith("requeue-song", {
      queueItemId: "q_item000002",
      next: true,
    });
    expect(screen.getByRole("status")).toHaveTextContent("isn't at this party");

    // Another song ending refetches.
    view.rerender(
      <QueueHistory
        connection={connection as never}
        snapshot={snapshot({ scoresVersion: 2 })}
        load={load}
      />
    );
    await act(async () => {});
    expect(load).toHaveBeenCalledTimes(2);
  });

  it("says when nothing has been sung, and shows a failed fetch", async () => {
    const connection = fakeConnection();
    render(
      <QueueHistory
        connection={connection as never}
        snapshot={snapshot()}
        load={async () => ({ entries: [] })}
      />
    );
    await act(async () => {});
    expect(screen.getByTestId("queue-history-empty")).toBeInTheDocument();
    const fetchImpl = vi.fn(async () => new Response("", { status: 500 }));
    await expect(
      fetchPartyHistory(5, fetchImpl as unknown as typeof fetch)
    ).rejects.toThrow("History failed (500)");
  });
});

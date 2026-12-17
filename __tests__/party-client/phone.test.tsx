import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { PhoneApp } from "@/components/phone/PhoneApp";
import { ALICE, BOB, NOW, item, onStage, snapshot, track } from "./fixtures";
import {
  fakeConnection,
  resetParty,
  setParty,
  type FakeConnection,
} from "./mockParty";

vi.mock("@/party/PartyProvider", () => import("./mockParty"));

const TRACKS = [track(1), track(2), track(3)];

function stubSearch(handler: (q: string) => Response | Promise<Response>) {
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string) =>
      handler(new URL(url, "http://x").searchParams.get("q") ?? "")
    )
  );
}

const asGuest = (over = {}) =>
  snapshot({
    you: { guestId: ALICE.id, screen: "phone", tvRole: null },
    queue: { scope: "guest", upcoming: [], mine: [], later: [], total: 0 },
    ...over,
  });

let connection: FakeConnection;

beforeEach(() => {
  resetParty();
  localStorage.clear();
  connection = fakeConnection();
  stubSearch(q =>
    Response.json({
      query: q,
      tracks: TRACKS.filter(t =>
        t.title.toLowerCase().includes(q.toLowerCase())
      ),
    })
  );
});

describe("PhoneApp", () => {
  it("links to the host screen for this room", () => {
    setParty({ status: "joined", snapshot: asGuest() }, connection);
    render(<PhoneApp />);
    expect(screen.getByTestId("host-link")).toHaveAttribute(
      "href",
      "/admin?room=KRAZ"
    );
    expect(screen.getByTestId("host-link")).toHaveTextContent("Host");
    expect(screen.queryByTestId("you-are-host")).toBeNull();
  });

  it("tells the host's phone it is the host", () => {
    const you = { guestId: ALICE.id, screen: "phone", tvRole: null };
    const snap = asGuest({ you: { ...you, isHost: true } });
    setParty({ status: "joined", snapshot: snap }, connection);
    render(<PhoneApp />);
    expect(screen.getByTestId("you-are-host")).toHaveTextContent(
      "You’re the host"
    );
    expect(screen.getByTestId("host-link")).toHaveTextContent("Host controls");
  });

  it("shows the party's over screen and starts over", () => {
    setParty({ status: "ended", snapshot: null }, connection);
    render(<PhoneApp />);
    expect(screen.getByTestId("status-ended")).toHaveTextContent(
      "The party's over"
    );
    fireEvent.click(screen.getByTestId("start-over-button"));
    expect(connection.startOver).toHaveBeenCalled();
  });

  it("shows connecting, then the outdated screen", () => {
    const { rerender } = render(<PhoneApp />);
    expect(screen.getByTestId("status-connecting")).toBeInTheDocument();
    act(() => setParty({ status: "outdated" }, connection));
    rerender(<PhoneApp />);
    expect(screen.getByTestId("status-outdated")).toBeInTheDocument();
  });

  it("joins from the form with the linked room code", async () => {
    connection.storedRoomCode.mockReturnValue("KRAZ");
    setParty(
      { status: "needs-setup", setupError: "That room code" },
      connection
    );
    render(<PhoneApp />);
    expect(screen.getByTestId("setup-error")).toHaveTextContent(
      "That room code"
    );
    expect(screen.getByTestId("room-code-input")).toHaveValue("KRAZ");
    const join = screen.getByTestId("join-session-button");
    expect(join).toBeDisabled();
    fireEvent.change(screen.getByTestId("username-input"), {
      target: { value: "  Alice " },
    });
    fireEvent.click(join);
    expect(connection.register).toHaveBeenCalledWith("Alice", "KRAZ");
  });

  it("shows the form as busy while joining", () => {
    setParty({ status: "joining", snapshot: null }, connection);
    render(<PhoneApp />);
    expect(screen.getByTestId("join-session-button")).toHaveTextContent(
      "Joining..."
    );
  });

  it("browses artists, adds a song and remembers it in My Songs", async () => {
    connection.replies["add-song"] = {
      ok: true,
      data: { queueItem: item(1), position: 2, etaAt: NOW + 3 * 60_000 },
    };
    setParty({ status: "joined", snapshot: asGuest() }, connection);
    render(<PhoneApp />);
    expect(screen.getByTestId("connection-status")).toBeInTheDocument();
    expect(screen.getByTestId("connection-status")).toHaveTextContent(
      "🎤 Alice"
    );

    const artists = await screen.findAllByTestId("artist-item");
    expect(artists.map(a => a.textContent)).toEqual([
      "Alpha Band2 songs",
      "Beta Crew1 song",
    ]);
    fireEvent.click(artists[1]);
    const songs = screen.getByTestId("artist-songs");
    expect(within(songs).getAllByTestId("song-item")).toHaveLength(1);
    fireEvent.click(within(songs).getByTestId("add-song-button"));

    expect(connection.act).toHaveBeenCalledWith("add-song", {
      trackId: "mock:t2",
    });
    const dialog = await screen.findByTestId("confirmation-dialog");
    expect(dialog).toHaveTextContent("Added to the queue!");
    expect(dialog).toHaveTextContent("Song 2 is number 2, in about 3 min.");

    fireEvent.click(screen.getByTestId("back-button"));
    expect(screen.getAllByTestId("artist-item")).toHaveLength(2);

    fireEvent.click(screen.getByTestId("my-songs-tab"));
    const mine = screen.getByTestId("history-section");
    expect(within(mine).getByText("Song 2")).toBeInTheDocument();
    fireEvent.click(screen.getByTestId("favorite-button"));
    expect(screen.getByTestId("favorites-section")).toBeInTheDocument();
    expect(screen.queryByTestId("history-section")).toBeNull();
    fireEvent.click(screen.getByTestId("requeue-button"));
    expect(connection.act).toHaveBeenCalledTimes(2);
  });

  it("explains a refused song and leaves My Songs alone", async () => {
    connection.replies["add-song"] = {
      ok: false,
      code: "SONG_LIMIT_REACHED",
      message: "You already have 3 songs waiting",
    };
    setParty({ status: "joined", snapshot: asGuest() }, connection);
    render(<PhoneApp />);
    fireEvent.click((await screen.findAllByTestId("artist-item"))[0]);
    fireEvent.click(screen.getAllByTestId("add-song-button")[0]);
    const dialog = await screen.findByTestId("confirmation-dialog");
    expect(dialog).toHaveTextContent("Not added");
    expect(dialog).toHaveTextContent("You already have 3 songs waiting");
    fireEvent.click(screen.getByTestId("my-songs-tab"));
    expect(screen.getByTestId("my-songs-empty")).toBeInTheDocument();
  });

  it("searches as you type", async () => {
    setParty({ status: "joined", snapshot: asGuest() }, connection);
    render(<PhoneApp />);
    fireEvent.change(screen.getByTestId("search-input"), {
      target: { value: "song 3" },
    });
    const results = await screen.findByTestId("search-results");
    await waitFor(() =>
      expect(within(results).getAllByTestId("song-title")).toHaveLength(1)
    );
    fireEvent.change(screen.getByTestId("search-input"), {
      target: { value: "zzz" },
    });
    expect(await screen.findByTestId("no-results")).toBeInTheDocument();
  });

  it("shows a search error", async () => {
    stubSearch(() => new Response("", { status: 500 }));
    setParty({ status: "joined", snapshot: asGuest() }, connection);
    render(<PhoneApp />);
    expect(await screen.findByTestId("search-error")).toBeInTheDocument();
  });

  it("shows the guest view of the queue and removes only my songs", async () => {
    const mineLater = item(4);
    const snap = onStage(
      1,
      { paused: true },
      {
        you: { guestId: ALICE.id, screen: "phone", tvRole: null },
        queue: {
          scope: "guest",
          upcoming: [item(2, BOB), item(3)],
          mine: [{ item: mineLater, position: 5, etaAt: null }],
          later: [
            { name: "Bob", avatarEmoji: "🎸", color: "#00ff00", songs: 2 },
            { name: "Cleo", avatarEmoji: "🎤", color: "#0000ff", songs: 1 },
          ],
          total: 6,
        },
      }
    );
    connection.replies["remove-song"] = {
      ok: false,
      code: "ALREADY_ON_STAGE",
      message: "That song is already on stage",
    };
    setParty({ status: "joined", snapshot: snap }, connection);
    render(<PhoneApp />);
    expect(screen.getByTestId("queue-tab")).toHaveTextContent("6");
    fireEvent.click(screen.getByTestId("queue-tab"));

    expect(screen.getByTestId("now-playing")).toHaveTextContent("Paused");
    const rows = screen.getAllByTestId("queue-item");
    expect(rows).toHaveLength(3);
    expect(within(rows[0]).queryByTestId("remove-song-button")).toBeNull();
    expect(rows[2]).toHaveTextContent("waiting for the host");
    expect(screen.getByTestId("later-singers")).toHaveTextContent(
      "Later: Bob ×2, Cleo"
    );

    fireEvent.click(within(rows[1]).getByTestId("remove-song-button"));
    expect(connection.act).toHaveBeenCalledWith("remove-song", {
      queueItemId: item(3).id,
    });
    expect(await screen.findByTestId("confirmation-dialog")).toHaveTextContent(
      "Not removed"
    );
  });

  it("lets the host remove anyone's song from the full queue", async () => {
    const snap = snapshot({
      you: { guestId: ALICE.id, screen: "phone", tvRole: null, isHost: true },
      queue: { scope: "full", items: [item(2, BOB)] },
    });
    setParty({ status: "joined", snapshot: snap }, connection);
    render(<PhoneApp />);
    fireEvent.click(screen.getByTestId("queue-tab"));
    fireEvent.click(screen.getByTestId("remove-song-button"));
    expect(screen.queryByTestId("confirmation-dialog")).toBeNull();
  });

  it("shows the empty queue", async () => {
    setParty({ status: "joined", snapshot: asGuest() }, connection);
    render(<PhoneApp />);
    fireEvent.click(screen.getByTestId("queue-tab"));
    expect(screen.getByTestId("empty-queue")).toBeInTheDocument();
  });

  it("tells the guest when a song waits for approval, and lists it", async () => {
    connection.replies["add-song"] = {
      ok: true,
      data: {
        queueItemId: item(1).id,
        awaitingApproval: true,
        position: null,
        etaAt: null,
      },
    };
    const snap = asGuest({
      requests: [item(1)],
      rules: {
        perSingerLimit: 0,
        comingSoonCount: 3,
        pinSet: true,
        approvalRequired: true,
        videoFallback: "unavailable",
        videoCacheBytes: 0,
        videoCacheSongs: 5,
        keylessSearch: "unavailable",
        autoplay: true,
        autoDj: true,
      },
    });
    setParty({ status: "joined", snapshot: snap }, connection);
    render(<PhoneApp />);
    fireEvent.click((await screen.findAllByTestId("artist-item"))[0]);
    fireEvent.click(screen.getAllByTestId("add-song-button")[0]);
    const dialog = await screen.findByTestId("confirmation-dialog");
    expect(dialog).toHaveTextContent("Sent to the host");

    fireEvent.click(screen.getByTestId("queue-tab"));
    const request = screen.getByTestId("my-request");
    expect(request).toHaveTextContent("Waiting for the host to approve");
    expect(screen.queryByTestId("empty-queue")).toBeNull();
    fireEvent.click(within(request).getByTestId("remove-song-button"));
    expect(connection.act).toHaveBeenCalledWith("remove-song", {
      queueItemId: item(1).id,
    });
  });
});

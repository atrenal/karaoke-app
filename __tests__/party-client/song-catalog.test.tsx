import { act, fireEvent, render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { SongListEntry, Track } from "@karaoke/shared";
import { SongCatalogSwitch } from "@/components/admin/SongCatalogSwitch";
import { CatalogBrowser } from "@/components/phone/CatalogBrowser";
import { forgetYouTubeSearchEnabled } from "@/party/catalog";
import {
  catalogQuery,
  fetchSongList,
  languageName,
  songDetails,
  youtubeSearchUrl,
} from "@/party/songlist";
import { snapshot, track } from "./fixtures";
import { fakeConnection } from "./mockParty";

const song = (n: number, over: Partial<SongListEntry> = {}): SongListEntry => ({
  id: `s${n}`,
  title: `Song ${n}`,
  artist: `Artist ${n}`,
  year: 2000 + n,
  durationSec: 200 + n,
  language: "en",
  popularity: 90 - n,
  genres: [],
  album: "",
  explicit: false,
  ...over,
});

const YT: Track = track(7, {
  id: "youtube:dQw4w9WgXcQ",
  source: "youtube",
  sourceId: "dQw4w9WgXcQ",
  kind: "video",
  hasLyrics: false,
});

const respond = (body: unknown) =>
  Promise.resolve(new Response(JSON.stringify(body)));

let fetchMock: ReturnType<typeof vi.fn>;
let songsAnswer: unknown;
let youtubeOn = false;

beforeEach(() => {
  forgetYouTubeSearchEnabled();
  youtubeOn = false;
  songsAnswer = {
    status: "ready",
    size: 2,
    songs: [song(1), song(2, { language: "fil", title: "Buwan" })],
    more: true,
  };
  fetchMock = vi.fn((url: string) => {
    if (url === "/api/config") return respond({ youtubeSearch: youtubeOn });
    if (url.startsWith("/api/songs")) return respond(songsAnswer);
    if (url.includes("source=youtube"))
      return respond({ query: "q", tracks: [YT] });
    return respond({ query: "", tracks: [] });
  });
  vi.stubGlobal("fetch", fetchMock);
});

const songUrls = () =>
  fetchMock.mock.calls
    .map(([url]) => url as string)
    .filter(url => url.startsWith("/api/songs"));

describe("song catalog on the phone", () => {
  it("browses popular songs, filters, and loads more", async () => {
    render(<CatalogBrowser onAdd={() => {}} songCatalog />);
    await screen.findAllByTestId("catalog-song");
    expect(screen.getByTestId("song-catalog")).toHaveTextContent(
      "Browse popular songs"
    );
    expect(screen.getAllByTestId("catalog-song")).toHaveLength(2);
    expect(screen.getAllByTestId("catalog-song")[1]).toHaveTextContent("Buwan");
    fireEvent.click(screen.getByTestId("song-lang-fil"));
    await vi.waitFor(() => expect(songUrls().at(-1)).toContain("lang=fil"));
    fireEvent.click(screen.getByTestId("song-decade-1990"));
    await vi.waitFor(() => expect(songUrls().at(-1)).toContain("decade=1990"));
    await screen.findByTestId("catalog-more");
    fireEvent.click(screen.getByTestId("catalog-more"));
    await vi.waitFor(() =>
      expect(screen.getAllByTestId("catalog-song")).toHaveLength(4)
    );
    expect(songUrls().at(-1)).toContain("offset=2");
  });

  it("is hidden when the host has it off, and says when it is loading", async () => {
    const { unmount } = render(<CatalogBrowser onAdd={() => {}} />);
    await act(async () => {});
    expect(screen.queryByTestId("song-catalog")).toBeNull();
    unmount();
    songsAnswer = { status: "loading", size: 0, songs: [], more: false };
    render(<CatalogBrowser onAdd={() => {}} songCatalog />);
    expect(
      await screen.findByTestId("song-catalog-loading")
    ).toBeInTheDocument();
  });

  it("finds a karaoke video for a picked song, then goes back", async () => {
    youtubeOn = true;
    const onAdd = vi.fn();
    render(<CatalogBrowser onAdd={onAdd} songCatalog />);
    await screen.findAllByTestId("catalog-song");
    await act(async () =>
      fireEvent.click(screen.getAllByTestId("catalog-song")[0])
    );
    expect(screen.getByTestId("song-picker-title")).toHaveTextContent("Song 1");
    const youtube = fetchMock.mock.calls
      .map(([url]) => url as string)
      .find(url => url.includes("source=youtube"));
    expect(youtube).toContain("q=Artist+1+Song+1+karaoke");
    fireEvent.click(await screen.findByTestId("add-song-button"));
    expect(onAdd).toHaveBeenCalledWith(YT);
    fireEvent.click(screen.getByTestId("song-picker-back"));
    expect(screen.queryByTestId("song-picker")).toBeNull();
    expect(screen.getAllByTestId("catalog-song")).toHaveLength(2);
  });

  it("links to YouTube when the party can't search it", async () => {
    render(<CatalogBrowser onAdd={() => {}} songCatalog />);
    await screen.findAllByTestId("catalog-song");
    await act(async () =>
      fireEvent.click(screen.getAllByTestId("catalog-song")[0])
    );
    expect(screen.getByTestId("song-picker-youtube-link")).toHaveAttribute(
      "href",
      youtubeSearchUrl("Artist 1 Song 1 karaoke")
    );
  });
});

describe("song catalog search", () => {
  it("searches the catalog as you type, with a filter hint", async () => {
    render(<CatalogBrowser onAdd={() => {}} songCatalog />);
    await screen.findAllByTestId("catalog-song");
    fireEvent.click(screen.getByTestId("song-lang-fil"));
    fireEvent.change(screen.getByTestId("search-input"), {
      target: { value: "buwan" },
    });
    // The search box's suggestions ask too (without filters), in either order.
    await vi.waitFor(() =>
      expect(songUrls()).toContain("/api/songs?q=buwan&lang=fil&limit=30")
    );
    await screen.findAllByTestId("search-suggestion");
    expect(screen.getByTestId("catalog-filtered")).toHaveTextContent(
      "Only Filipino"
    );
    const unfiltered = () =>
      songUrls().filter(url => url === "/api/songs?q=buwan&limit=30").length;
    const before = unfiltered();
    fireEvent.click(screen.getByTestId("catalog-clear-filters"));
    await vi.waitFor(() => expect(unfiltered()).toBe(before + 1));
  });

  it("leaves pasted YouTube links to the YouTube search", async () => {
    render(<CatalogBrowser onAdd={() => {}} songCatalog />);
    await screen.findAllByTestId("catalog-song");
    const before = songUrls().length;
    fireEvent.change(screen.getByTestId("search-input"), {
      target: { value: "https://youtu.be/dQw4w9WgXcQ" },
    });
    await act(async () => {
      await new Promise(r => setTimeout(r, 300));
    });
    expect(screen.queryByTestId("song-catalog")).toBeNull();
    expect(songUrls()).toHaveLength(before);
  });

  it("drops a page that answers after the filter changed", async () => {
    let release: (v: Response) => void = () => {};
    render(<CatalogBrowser onAdd={() => {}} songCatalog />);
    await screen.findAllByTestId("catalog-song");
    fetchMock.mockImplementationOnce(
      () => new Promise<Response>(r => (release = r))
    );
    fireEvent.click(screen.getByTestId("catalog-more"));
    songsAnswer = {
      status: "ready",
      size: 1,
      songs: [song(9, { title: "Fresh", explicit: true })],
      more: false,
    };
    fireEvent.click(screen.getByTestId("song-lang-ko"));
    await screen.findByText("Fresh");
    await act(async () =>
      release(
        new Response(
          JSON.stringify({
            status: "ready",
            size: 2,
            songs: [song(5)],
            more: false,
          })
        )
      )
    );
    expect(screen.getAllByTestId("catalog-song")).toHaveLength(1);
    expect(screen.getByTestId("catalog-explicit")).toBeInTheDocument();
  });

  it("shows the server's message and retries", async () => {
    fetchMock.mockImplementation((url: string) =>
      url.startsWith("/api/songs")
        ? Promise.resolve(
            new Response(JSON.stringify({ message: "Lots of searches" }), {
              status: 429,
            })
          )
        : respond({ query: "", tracks: [] })
    );
    render(<CatalogBrowser onAdd={() => {}} songCatalog />);
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Lots of searches"
    );
    fetchMock.mockImplementation((url: string) =>
      url.startsWith("/api/songs")
        ? respond(songsAnswer)
        : respond({ query: "", tracks: [] })
    );
    fireEvent.click(screen.getByTestId("catalog-retry"));
    expect(await screen.findAllByTestId("catalog-song")).toHaveLength(2);
  });
});

describe("song catalog helpers", () => {
  it("formats details and language names", () => {
    expect(songDetails(song(1, { durationSec: 65 }))).toBe(
      "2001 · 1:05 · English"
    );
    expect(songDetails(song(1, { year: null, durationSec: null }))).toBe(
      "English"
    );
    expect(languageName("xx")).toBe("XX");
  });

  it("rejects failed answers", async () => {
    const failing = vi.fn(() =>
      Promise.resolve(new Response("{}", { status: 500 }))
    );
    await expect(
      fetchSongList({ q: "x" }, failing as unknown as typeof fetch)
    ).rejects.toThrow("Couldn't load the song catalog.");
    expect(catalogQuery("https://example.com/x")).toBeNull();
    expect(catalogQuery("x".repeat(101))).toBeNull();
    expect(catalogQuery("queen")).toBe("queen");
  });
});

describe("SongCatalogSwitch (host)", () => {
  it("says when the server has no catalog", () => {
    render(
      <SongCatalogSwitch
        connection={fakeConnection() as never}
        snapshot={snapshot()}
      />
    );
    expect(screen.getByTestId("song-catalog-unavailable")).toBeInTheDocument();
  });

  it("switches the catalog off", async () => {
    const connection = fakeConnection();
    render(
      <SongCatalogSwitch
        connection={connection as never}
        snapshot={snapshot({ rules: { songCatalog: "on" } })}
      />
    );
    const toggle = screen.getByTestId("song-catalog-toggle");
    expect(toggle).toBeChecked();
    await act(async () => fireEvent.click(toggle));
    expect(connection.act).toHaveBeenLastCalledWith("set-song-catalog", {
      on: false,
    });
  });
});

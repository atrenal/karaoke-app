import { act, fireEvent, render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { SongListEntry } from "@karaoke/shared";
import { CatalogBrowser } from "@/components/phone/CatalogBrowser";
import { cycle } from "@/components/phone/SearchSuggestions";
import { forgetYouTubeSearchEnabled } from "@/party/catalog";
import {
  artistCompletions,
  fetchSuggestions,
  forgetSuggestions,
  highlight,
  matchesPrefix,
  suggestable,
} from "@/party/suggest";
import { track } from "./fixtures";

const song = (n: number, over: Partial<SongListEntry> = {}): SongListEntry => ({
  id: `s${n}`,
  title: `Song ${n}`,
  artist: `Artist ${n}`,
  year: 1990 + n,
  durationSec: 200,
  language: "en",
  popularity: 90 - n,
  genres: [],
  album: "",
  explicit: false,
  ...over,
});

const QUEEN = [
  song(1, { title: "Bohemian Rhapsody", artist: "Queen" }),
  song(2, { title: "Don't Stop Me Now", artist: "Queen" }),
  song(3, { title: "Under Pressure", artist: "Queen, David Bowie" }),
  song(4, { title: "Queen of the Night", artist: "Whitney Houston" }),
  song(5, { title: "Dancing Queen", artist: "ABBA" }),
  song(6, { title: "Killer Queen", artist: "Queensrÿche" }),
];

// A few milliseconds late, like a network: requests overlap as they would live.
const respond = (body: unknown) =>
  new Promise<Response>(resolve =>
    setTimeout(() => resolve(new Response(JSON.stringify(body))), 5)
  );

let fetchMock: ReturnType<typeof vi.fn>;
let songsAnswer: unknown;

beforeEach(() => {
  forgetSuggestions();
  forgetYouTubeSearchEnabled();
  songsAnswer = { status: "ready", size: 6, songs: QUEEN, more: false };
  fetchMock = vi.fn((url: string) => {
    if (url === "/api/config") return respond({ youtubeSearch: false });
    if (url.startsWith("/api/songs")) return respond(songsAnswer);
    if (url.startsWith("/api/catalog/search?q=que"))
      return respond({ query: "que", tracks: [track(9, { title: "Queue" })] });
    return respond({ query: "", tracks: [] });
  });
  vi.stubGlobal("fetch", fetchMock);
});

const urls = (prefix: string) =>
  fetchMock.mock.calls
    .map(([url]) => url as string)
    .filter(url => url.startsWith(prefix));

const type = async (text: string) => {
  await act(async () => {
    fireEvent.change(screen.getByTestId("search-input"), {
      target: { value: text },
    });
  });
  return screen.findAllByTestId("search-suggestion");
};

describe("suggestion helpers", () => {
  it("skips one letter and links, but not one CJK character", () => {
    expect(suggestable("q")).toBe(false);
    expect(suggestable("qu")).toBe(true);
    expect(suggestable("愛")).toBe(true);
    expect(suggestable("https://youtu.be/dQw4w9WgXcQ")).toBe(false);
    expect(suggestable("youtube.com/watch?v=x")).toBe(false);
    expect(suggestable("www.example.com")).toBe(false);
    expect(suggestable("Live at www.party")).toBe(true);
    expect(suggestable("ｱｲ".slice(0, 1))).toBe(true);
    expect(suggestable("x".repeat(101))).toBe(false);
  });

  it("matches word prefixes and completes distinct artists", () => {
    expect(matchesPrefix("Queen", "que")).toBe(true);
    expect(matchesPrefix("David Bowie", "bow da")).toBe(true);
    expect(matchesPrefix("ABBA", "que")).toBe(false);
    expect(artistCompletions(QUEEN, "que", 5)).toEqual([
      "Queen",
      "Queensrÿche",
    ]);
    expect(artistCompletions(QUEEN, "queen")).toEqual(["Queensrÿche"]);
    expect(
      artistCompletions([song(1, { artist: "Beyoncé" })], "beyon")
    ).toEqual(["Beyoncé"]);
    const ewf = [
      song(1, { artist: "Earth, Wind & Fire" }),
      song(5, { artist: "Earth, Wind & Fire" }),
      song(2, { artist: "Earth, Wind & Fire, The Emotions" }),
      song(3, { artist: "Simon & Garfunkel" }),
      song(4, { artist: "Sidhu Moose Wala, Bohemia" }),
      song(6, { artist: "Gorillaz featuring De La Soul" }),
      song(7, { artist: "Tyler, The Creator ft. Kali Uchis" }),
      song(8, { artist: "Tyler, The Creator" }),
      song(9, { artist: "Tyler, The Creator" }),
    ];
    expect(artistCompletions(ewf, "ea", 5)).toEqual(["Earth, Wind & Fire"]);
    expect(artistCompletions(ewf, "go", 5)).toEqual(["Gorillaz"]);
    expect(artistCompletions(ewf, "ty", 5)).toEqual(["Tyler, The Creator"]);
    expect(artistCompletions(ewf, "si", 5)).toEqual([
      "Simon & Garfunkel",
      "Sidhu Moose Wala",
    ]);
  });

  it("marks the typed start of each word", () => {
    expect(highlight("Dancing Queen", "que")).toEqual([
      { text: "Dancing", match: false },
      { text: " ", match: false },
      { text: "Que", match: true },
      { text: "en", match: false },
    ]);
    expect(highlight("Queen", "")).toEqual([{ text: "Queen", match: false }]);
    expect(highlight("Beyoncé", "beyonce")).toEqual([
      { text: "Beyoncé", match: true },
    ]);
    expect(highlight("Ångström", "ang")).toEqual([
      { text: "Ång", match: true },
      { text: "ström", match: false },
    ]);
  });

  it("wraps through the box and the options", () => {
    expect(cycle(-1, 1, 3)).toBe(0);
    expect(cycle(2, 1, 3)).toBe(-1);
    expect(cycle(-1, -1, 3)).toBe(2);
    expect(cycle(0, -1, 3)).toBe(-1);
  });

  it("caches answers and falls back to the party catalog", async () => {
    await fetchSuggestions("Que", true);
    await fetchSuggestions("que ", true);
    expect(urls("/api/songs")).toHaveLength(1);
    songsAnswer = { status: "off", size: 0, songs: [], more: false };
    const found = await fetchSuggestions("quee", true);
    expect(found.map(s => s.kind)).toEqual(["track"]);
  });

  it("doesn't cache stand-in answers while the catalog is loading", async () => {
    songsAnswer = { status: "loading", size: 0, songs: [], more: false };
    const early = await fetchSuggestions("que", true);
    expect(early.map(s => s.kind)).toEqual(["track"]);
    songsAnswer = { status: "ready", size: 6, songs: QUEEN, more: false };
    const ready = await fetchSuggestions("que", true);
    expect(ready[0]).toMatchObject({ kind: "artist", name: "Queen" });
  });
});

describe("search suggestions on the phone", () => {
  it("suggests artists and songs as you type, highlighting the match", async () => {
    render(<CatalogBrowser onAdd={() => {}} songCatalog />);
    const options = await type("que");
    expect(options.map(o => o.getAttribute("data-kind"))).toEqual([
      "artist",
      "artist",
      "song",
      "song",
      "song",
      "song",
      "song",
    ]);
    expect(options[0]).toHaveTextContent("Queen");
    expect(options[2]).toHaveTextContent("Bohemian Rhapsody");
    expect(options[0].querySelector("strong")).toHaveTextContent("Que");
    expect(urls("/api/songs?q=que&limit=30")).toHaveLength(1);
    expect(screen.getByTestId("search-input")).toHaveAttribute(
      "aria-expanded",
      "true"
    );
    for (const o of options) expect(o.id).toMatch(/^search-suggestions-\d+$/);
    // The catalog list below asked for the same page: one request, not two.
    expect(urls("/api/songs?q=que&")).toHaveLength(1);
  });

  it("narrows the last answer while typing, and drops late answers", async () => {
    let release: () => void = () => {};
    render(<CatalogBrowser onAdd={() => {}} songCatalog />);
    await type("que");
    fetchMock.mockImplementation((url: string) => {
      if (!url.startsWith("/api/songs?q=queen+o&")) return respond(songsAnswer);
      // The answer for "queen o" is slow and arrives after "queen of"'s.
      return new Promise<Response>(resolve => {
        release = () => resolve(new Response(JSON.stringify(songsAnswer)));
      });
    });
    const narrowed = await type("queen o");
    expect(narrowed.map(o => o.textContent)).toEqual([
      expect.stringContaining("Queen of the Night"),
    ]);
    songsAnswer = {
      status: "ready",
      size: 1,
      songs: [song(7, { title: "Queen of Hearts", artist: "Juice Newton" })],
      more: false,
    };
    await type("queen of");
    await vi.waitFor(() =>
      expect(
        screen.getAllByTestId("search-suggestion").at(-1)
      ).toHaveTextContent("Queen of Hearts")
    );
    songsAnswer = { status: "ready", size: 6, songs: QUEEN, more: false };
    await act(async () => release());
    expect(screen.getAllByTestId("search-suggestion").at(-1)).toHaveTextContent(
      "Queen of Hearts"
    );
  });

  it("opens the video picker for a song and searches an artist", async () => {
    render(<CatalogBrowser onAdd={() => {}} songCatalog />);
    const options = await type("que");
    await act(async () => fireEvent.click(options[2]));
    expect(screen.getByTestId("song-picker-title")).toHaveTextContent(
      "Bohemian Rhapsody"
    );
    expect(screen.queryByTestId("search-suggestions")).toBeNull();
    const again = await type("quee");
    await act(async () => fireEvent.click(again[0]));
    expect(screen.getByTestId("search-input")).toHaveValue("Queen");
  });

  it("works from the keyboard and closes on Escape", async () => {
    render(<CatalogBrowser onAdd={() => {}} songCatalog />);
    await type("que");
    const input = screen.getByTestId("search-input");
    fireEvent.keyDown(input, { key: "ArrowDown" });
    fireEvent.keyDown(input, { key: "ArrowDown" });
    const second = screen.getAllByTestId("search-suggestion")[1];
    expect(second).toHaveAttribute("aria-selected", "true");
    expect(input.getAttribute("aria-activedescendant")).toBe(second.id);
    await act(async () => fireEvent.keyDown(input, { key: "Enter" }));
    expect(input).toHaveValue("Queensrÿche");
    await screen.findAllByTestId("search-suggestion");
    fireEvent.keyDown(input, { key: "Escape" });
    expect(screen.queryByTestId("search-suggestions")).toBeNull();
    fireEvent.keyDown(input, { key: "ArrowDown" });
    expect(screen.getByTestId("search-suggestions")).toBeInTheDocument();
  });

  it("suggests the party's own songs when the song catalog is off", async () => {
    render(<CatalogBrowser onAdd={() => {}} />);
    const options = await type("que");
    expect(options).toHaveLength(1);
    expect(options[0]).toHaveTextContent("Queue");
    await act(async () => fireEvent.click(options[0]));
    expect(screen.getByTestId("search-input")).toHaveValue("Queue");
    expect(urls("/api/songs")).toHaveLength(0);
  });
});

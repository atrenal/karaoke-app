import { act, fireEvent, render, screen, within } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { CatalogBrowser } from "@/components/phone/CatalogBrowser";
import {
  YouTubeSearch,
  youtubeSearchUrl,
} from "@/components/phone/YouTubeSearch";
import { forgetYouTubeSearchEnabled } from "@/party/catalog";
import { filterTracks, sortSongs, sortsFor } from "@/party/sort";
import { track } from "./fixtures";

const ZED = track(1, {
  title: "Zebra Crossing",
  artist: "Mia",
  durationSec: 200,
});
const ALF = track(2, { title: "apple pie", artist: "Zoe", durationSec: 120 });
const MID = track(3, {
  title: "Middle Ground",
  artist: "Abe",
  durationSec: 160,
  kind: "video",
  hasLyrics: false,
});
const TRACKS = [ZED, ALF, MID];

const titles = (root: HTMLElement) =>
  within(root)
    .getAllByTestId("song-title")
    .map(el => el.textContent);

function stubFetch(youtubeSearch = false) {
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string) => {
      if (url === "/api/config") return Response.json({ youtubeSearch });
      const q = new URL(url, "http://x").searchParams.get("q") ?? "";
      const found = TRACKS.filter(t =>
        `${t.title} ${t.artist}`.toLowerCase().includes(q.toLowerCase())
      );
      return Response.json({ query: q, tracks: found });
    })
  );
}

beforeEach(() => {
  forgetYouTubeSearchEnabled();
  stubFetch();
});

describe("sortSongs", () => {
  const songs = [
    { title: "B", artist: "y", year: 1999, durationSec: 100 },
    { title: "a", artist: "z", year: null, durationSec: null },
    { title: "C", artist: "x", year: 2012, durationSec: 50 },
  ];
  const order = (sort: Parameters<typeof sortSongs>[1]) =>
    sortSongs(songs, sort).map(s => s.title);

  it("keeps the server's order for best match", () => {
    expect(order("match")).toEqual(["B", "a", "C"]);
  });

  it("sorts by name and artist, ignoring case", () => {
    expect(order("title")).toEqual(["a", "B", "C"]);
    expect(order("artist")).toEqual(["C", "B", "a"]);
  });

  it("sorts by year either way, with unknown years last", () => {
    expect(order("year-new")).toEqual(["C", "B", "a"]);
    expect(order("year-old")).toEqual(["B", "C", "a"]);
  });

  it("sorts shortest first, with unknown lengths last", () => {
    expect(order("length")).toEqual(["C", "B", "a"]);
  });

  it("doesn't change the list it was given", () => {
    sortSongs(songs, "title");
    expect(songs[0].title).toBe("B");
  });

  it("offers year sorts only when some song has a year", () => {
    expect(sortsFor(songs)).toContain("year-new");
    expect(sortsFor(TRACKS)).not.toContain("year-new");
    expect(sortsFor(TRACKS)).toContain("title");
  });

  it("filters lyric songs and karaoke videos", () => {
    expect(filterTracks(TRACKS, "all")).toHaveLength(3);
    expect(filterTracks(TRACKS, "video")).toEqual([MID]);
    expect(filterTracks(TRACKS, "lyrics")).toEqual([ZED, ALF]);
    const silent = track(4, { hasLyrics: false });
    expect(filterTracks([silent], "lyrics")).toEqual([]);
    expect(filterTracks([silent], "video")).toEqual([]);
  });
});

describe("sorting in the phone's search", () => {
  it("keeps the options tucked away until the sort button is tapped", async () => {
    render(<CatalogBrowser onAdd={vi.fn()} />);
    await screen.findByTestId("artist-results");
    expect(screen.queryByTestId("sort-panel")).toBeNull();
    const button = screen.getByTestId("sort-button");
    expect(button).toHaveAttribute("aria-expanded", "false");
    fireEvent.click(button);
    expect(button).toHaveAttribute("aria-expanded", "true");
    expect(screen.getByTestId("sort-panel")).toBeVisible();
    expect(screen.queryByTestId("sort-option-year-new")).toBeNull();
    fireEvent.click(button);
    expect(screen.queryByTestId("sort-panel")).toBeNull();
  });

  it("sorts search results by name, artist and length", async () => {
    render(<CatalogBrowser onAdd={vi.fn()} />);
    fireEvent.change(screen.getByTestId("search-input"), {
      target: { value: "e" },
    });
    const results = await screen.findByTestId("search-results");
    await vi.waitFor(() => expect(titles(results)).toHaveLength(3));
    fireEvent.click(screen.getByTestId("sort-button"));
    fireEvent.click(screen.getByTestId("sort-option-title"));
    expect(titles(results)).toEqual([
      "apple pie",
      "Middle Ground",
      "Zebra Crossing",
    ]);
    expect(screen.getByTestId("sort-option-title")).toHaveAttribute(
      "aria-pressed",
      "true"
    );
    fireEvent.click(screen.getByTestId("sort-option-artist"));
    expect(titles(results)).toEqual([
      "Middle Ground",
      "Zebra Crossing",
      "apple pie",
    ]);
    fireEvent.click(screen.getByTestId("sort-option-length"));
    expect(titles(results)).toEqual([
      "apple pie",
      "Middle Ground",
      "Zebra Crossing",
    ]);
    expect(screen.getByTestId("sort-active-dot")).toBeInTheDocument();
    fireEvent.click(screen.getByTestId("sort-reset"));
    expect(titles(results)).toEqual([
      "Zebra Crossing",
      "apple pie",
      "Middle Ground",
    ]);
    expect(screen.queryByTestId("sort-active-dot")).toBeNull();
  });

  it("filters to karaoke videos and says when the filter hides everything", async () => {
    render(<CatalogBrowser onAdd={vi.fn()} />);
    fireEvent.change(screen.getByTestId("search-input"), {
      target: { value: "zebra" },
    });
    const results = await screen.findByTestId("search-results");
    await vi.waitFor(() => expect(titles(results)).toHaveLength(1));
    fireEvent.click(screen.getByTestId("sort-button"));
    fireEvent.click(screen.getByTestId("filter-option-video"));
    expect(screen.getByTestId("no-results")).toHaveTextContent(
      "Try another filter"
    );
  });

  it("lists every song when browsing with a song sort", async () => {
    render(<CatalogBrowser onAdd={vi.fn()} />);
    await screen.findByTestId("artist-results");
    fireEvent.click(screen.getByTestId("sort-button"));
    fireEvent.click(screen.getByTestId("sort-option-title"));
    expect(screen.queryByTestId("artist-results")).toBeNull();
    expect(titles(screen.getByTestId("all-songs"))).toEqual([
      "apple pie",
      "Middle Ground",
      "Zebra Crossing",
    ]);
    fireEvent.click(screen.getByTestId("sort-option-artist"));
    expect(screen.queryByTestId("all-songs")).toBeNull();
    const artists = screen.getAllByTestId("artist-item");
    expect(artists.map(a => a.textContent)).toEqual([
      "Abe1 song",
      "Mia1 song",
      "Zoe1 song",
    ]);
  });
});

describe("no matches goes straight to YouTube", () => {
  it("offers YouTube search when nothing in the party matches", async () => {
    stubFetch(true);
    render(<CatalogBrowser onAdd={vi.fn()} />);
    fireEvent.change(screen.getByTestId("search-input"), {
      target: { value: "nothing like this" },
    });
    expect(await screen.findByTestId("no-results")).toHaveTextContent(
      "Try YouTube"
    );
    expect(
      await screen.findByTestId("youtube-search-button")
    ).toHaveTextContent("Search YouTube for “nothing like this”");
  });

  it("links to YouTube's own search when the party can't search it", async () => {
    render(<YouTubeSearch query="abba" onAdd={vi.fn()} tokens={() => ["t"]} />);
    await act(async () => {});
    const link = screen.getByTestId("youtube-open-link");
    expect(link).toHaveAttribute("href", youtubeSearchUrl("abba"));
    expect(link).toHaveAttribute("target", "_blank");
    expect(link).toHaveTextContent("Search YouTube for “abba”");
    expect(screen.queryByTestId("youtube-search-button")).toBeNull();
  });

  it("asks YouTube for karaoke versions, once", () => {
    expect(youtubeSearchUrl("abba")).toBe(
      "https://www.youtube.com/results?search_query=abba+karaoke"
    );
    expect(youtubeSearchUrl("abba karaoke")).toBe(
      "https://www.youtube.com/results?search_query=abba+karaoke"
    );
  });
});

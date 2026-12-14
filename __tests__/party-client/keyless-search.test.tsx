import { act, fireEvent, render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Track } from "@karaoke/shared";
import { KeylessSearch } from "@/components/admin/KeylessSearch";
import { YouTubeSearch } from "@/components/phone/YouTubeSearch";
import { forgetYouTubeSearchEnabled } from "@/party/catalog";
import { snapshot, track } from "./fixtures";
import { fakeConnection } from "./mockParty";

const YT: Track = track(7, {
  id: "youtube:dQw4w9WgXcQ",
  source: "youtube",
  sourceId: "dQw4w9WgXcQ",
  kind: "video",
  hasLyrics: false,
});
const FAILED = "YouTube search isn't working right now. Paste a link instead.";

function respond(body: unknown, status = 200) {
  return Promise.resolve(new Response(JSON.stringify(body), { status }));
}

let fetchMock: ReturnType<typeof vi.fn>;
let apiKey = false;
let answer: unknown = { query: "q", tracks: [YT] };

beforeEach(() => {
  forgetYouTubeSearchEnabled();
  apiKey = false;
  answer = { query: "q", tracks: [YT] };
  fetchMock = vi.fn((url: string) =>
    url === "/api/config" ? respond({ youtubeSearch: apiKey }) : respond(answer)
  );
  vi.stubGlobal("fetch", fetchMock);
});

describe("KeylessSearch (host)", () => {
  it("says so when the server has no yt-dlp", async () => {
    render(
      <KeylessSearch
        connection={fakeConnection() as never}
        snapshot={snapshot()}
      />
    );
    await act(async () => {});
    expect(screen.getByTestId("keyless-search-unavailable")).toHaveTextContent(
      /doesn.t have yt-dlp/
    );
    expect(screen.queryByTestId("keyless-search-toggle")).toBeNull();
  });

  it("is off by default, warns about the terms, and switches on", async () => {
    const connection = fakeConnection();
    render(
      <KeylessSearch
        connection={connection as never}
        snapshot={snapshot({ rules: { keylessSearch: "off" } })}
      />
    );
    await act(async () => {});
    const toggle = screen.getByTestId("keyless-search-toggle");
    expect(toggle).not.toBeChecked();
    expect(screen.getByTestId("keyless-search")).toHaveTextContent(
      /terms of service/
    );
    expect(screen.queryByTestId("keyless-search-key")).toBeNull();
    await act(async () => fireEvent.click(toggle));
    expect(connection.act).toHaveBeenLastCalledWith("set-keyless-search", {
      on: true,
    });
  });

  it("notes that an API key wins", async () => {
    apiKey = true;
    render(
      <KeylessSearch
        connection={fakeConnection() as never}
        snapshot={snapshot({ rules: { keylessSearch: "on" } })}
      />
    );
    await act(async () => {});
    expect(screen.getByTestId("keyless-search-toggle")).toBeChecked();
    expect(screen.getByTestId("keyless-search-key")).toBeVisible();
  });
});

describe("YouTube search on the phone without a key", () => {
  it("offers search by name when the host switched it on", async () => {
    const onAdd = vi.fn();
    render(
      <YouTubeSearch query="abba" onAdd={onAdd} tokens={() => ["t"]} keyless />
    );
    await act(async () => {});
    const button = screen.getByTestId("youtube-search-button");
    expect(button).toHaveTextContent("Search YouTube for “abba”");
    await act(async () => fireEvent.click(button));
    expect(screen.getByTestId("youtube-results")).toHaveTextContent(YT.title);
    fireEvent.click(screen.getByTestId("add-song-button"));
    expect(onAdd).toHaveBeenCalledWith(YT);
  });

  it("shows the server's notice when yt-dlp fails", async () => {
    answer = { query: "q", tracks: [], notice: FAILED };
    render(
      <YouTubeSearch
        query="abba"
        onAdd={vi.fn()}
        tokens={() => ["t"]}
        keyless
      />
    );
    await act(async () => {});
    await act(async () =>
      fireEvent.click(screen.getByTestId("youtube-search-button"))
    );
    expect(screen.getByTestId("youtube-notice")).toHaveTextContent(FAILED);
  });

  it("still asks for a link while it's off", async () => {
    render(<YouTubeSearch query="abba" onAdd={vi.fn()} tokens={() => ["t"]} />);
    await act(async () => {});
    expect(screen.getByTestId("youtube-hint")).toBeVisible();
  });
});

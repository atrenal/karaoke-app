// @vitest-environment node
// The Party DJ's picks (catalog/related.ts).
import { describe, expect, it, vi } from "vitest";
import type { Track } from "@karaoke/shared";
import {
  DJ_MAX_SEC,
  createRelatedFinder,
} from "../../packages/server/src/catalog/related.ts";
import { Songbook } from "../../packages/server/src/catalog/songbook.ts";
import { openDb } from "../../packages/server/src/store/db.ts";
import { SHORT, VIDEO_YT } from "./helpers.ts";

const yt = (id: string, title: string, artist = "Adele"): Track => ({
  ...VIDEO_YT,
  id: `youtube:${id}`,
  sourceId: id,
  title,
  artist,
});

const SEED = yt("seed", "Hello");

function youtube(tracks: Track[]) {
  return { search: vi.fn(async () => ({ tracks })) };
}

describe("related songs", () => {
  it("asks YouTube for the artist's karaoke songs and skips what played", async () => {
    const search = youtube([
      yt("seed", "Hello"),
      yt("again", "Hello (Karaoke Version)"),
      yt("played", "Skyfall"),
      { ...yt("long", "Live at the Albert Hall"), durationSec: DJ_MAX_SEC + 1 },
      yt("next", "Someone Like You"),
    ]);
    const find = createRelatedFinder({ youtube: search });
    const pick = await find(SEED, [yt("played", "Skyfall")]);
    expect(search.search).toHaveBeenCalledWith("Adele karaoke", 15);
    expect(pick?.id).toBe("youtube:next");
  });

  it("follows only YouTube songs", async () => {
    const search = youtube([yt("next", "Someone Like You")]);
    const find = createRelatedFinder({ youtube: search });
    expect(await find(SHORT, [])).toBeNull();
    expect(search.search).not.toHaveBeenCalled();
  });

  it("falls back to the songbook: the same artist, then its favourites", async () => {
    const songbook = new Songbook(openDb(":memory:"), () => 1);
    songbook.remember(yt("fav", "Dancing Queen", "ABBA"));
    songbook.remember(yt("fav", "Dancing Queen", "ABBA"));
    songbook.remember(yt("same", "Rolling in the Deep"));
    const failing = {
      search: vi.fn(async () => {
        throw new Error("offline");
      }),
    };
    const log = vi.fn();
    const find = createRelatedFinder({ youtube: failing, songbook, log });
    expect((await find(SEED, []))?.id).toBe("youtube:same");
    expect(log).toHaveBeenCalledWith(expect.stringContaining("offline"));
    const next = await find(SEED, [yt("same", "Rolling in the Deep")]);
    expect(next?.id).toBe("youtube:fav");
  });

  it("finds nothing when everything has played", async () => {
    const find = createRelatedFinder({ youtube: youtube([SEED]) });
    expect(await find(SEED, [])).toBeNull();
  });
});

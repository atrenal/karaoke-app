import { describe, expect, it } from "vitest";
import { CONTRACT_VERSION } from "@karaoke/shared";
import { GET } from "@/app/api/config/route";

describe("GET /api/config", () => {
  it("reports the contract version and is never cached", async () => {
    const res = await GET();
    expect(await res.json()).toEqual({
      contractVersion: CONTRACT_VERSION,
      youtubeSearch: false,
    });
    expect(res.headers.get("cache-control")).toBe("no-store");
  });

  it("says YouTube search is on when an API key is set", async () => {
    process.env.YOUTUBE_API_KEY = "key";
    try {
      expect(await (await GET()).json()).toMatchObject({ youtubeSearch: true });
    } finally {
      delete process.env.YOUTUBE_API_KEY;
    }
  });
});

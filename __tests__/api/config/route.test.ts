import { describe, expect, it } from "vitest";
import { CONTRACT_VERSION } from "@karaoke/shared";
import { GET } from "@/app/api/config/route";

describe("GET /api/config", () => {
  it("reports the contract version and is never cached", async () => {
    const res = await GET();
    expect(await res.json()).toEqual({ contractVersion: CONTRACT_VERSION });
    expect(res.headers.get("cache-control")).toBe("no-store");
  });
});

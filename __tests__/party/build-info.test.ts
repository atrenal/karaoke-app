import { describe, expect, it } from "vitest";
import { readBuildInfo } from "../../packages/server/src/build-info.ts";

describe("readBuildInfo", () => {
  it("prefers APP_VERSION and GIT_COMMIT, shortening the commit to 7 characters", () => {
    expect(
      readBuildInfo({
        APP_VERSION: "2.0.1",
        GIT_COMMIT: "0123456789abcdef0123456789abcdef01234567",
      })
    ).toEqual({ version: "2.0.1", commit: "0123456" });
  });

  it("reports an unknown commit as unknown, and trims blanks", () => {
    expect(
      readBuildInfo({ APP_VERSION: " 3.0.0 ", GIT_COMMIT: "unknown" })
    ).toEqual({ version: "3.0.0", commit: "unknown" });
  });

  it("falls back to package.json and git when nothing is set", () => {
    const info = readBuildInfo({});
    expect(info.version).toMatch(/^\d+\.\d+\.\d+/);
    expect(info.commit).toMatch(/^(unknown|[0-9a-f]{7})$/);
  });
});

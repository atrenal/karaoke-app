import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { SOUNDS } from "@karaoke/shared";

const dir = join(process.cwd(), "public", "sounds");
const credits = readFileSync(join(dir, "CREDITS.md"), "utf8");
const rows = credits.split("\n").filter(line => /^\| `\w+\.mp3`/.test(line));

describe("soundboard assets", () => {
  it("ships exactly one mp3 per sound", () => {
    const files = readdirSync(dir).filter(f => f.endsWith(".mp3"));
    expect(files.sort()).toEqual(SOUNDS.map(s => `${s}.mp3`).sort());
  });

  it("credits every sound once, with a Freesound link and a CC0 license", () => {
    for (const sound of SOUNDS) {
      const row = rows.filter(r => r.startsWith(`| \`${sound}.mp3\``));
      expect(row, sound).toHaveLength(1);
      expect(row[0], sound).toMatch(/https:\/\/freesound\.org\/s\/\d+\//);
      expect(row[0], sound).toMatch(/\| CC0 1\.0 +\|$/);
    }
    expect(rows).toHaveLength(SOUNDS.length);
  });
});

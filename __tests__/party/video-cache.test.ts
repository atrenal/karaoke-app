// @vitest-environment node
// The yt-dlp cache: one download at a time, nothing partial left behind.
import {
  mkdtempSync,
  readFileSync,
  readdirSync,
  statSync,
  utimesSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { describe, expect, it } from "vitest";
import {
  YtDlpCache,
  runCommand,
  type Run,
} from "../../packages/server/src/media/video-cache.ts";
import { progressTracker } from "../../packages/server/src/media/run.ts";

const ID = "dQw4w9WgXcQ";
const OTHER = "AAAAAAAAAAA";

type Mode = "ok" | "fail" | "hang";

/** A fake yt-dlp: --version works; a download writes a .part, then the file. */
function fakeYtDlp(mode: Mode = "ok") {
  const calls: string[][] = [];
  const run: Run = async (bin, args, _timeout, signal) => {
    calls.push([bin, ...args]);
    if (bin === "ffmpeg") return { code: 1, stderr: "" };
    if (args.includes("--version")) return { code: 0, stderr: "" };
    const out = args[args.indexOf("-o") + 1].replace("%(ext)s", "mp4");
    writeFileSync(`${out}.part`, Buffer.alloc(300));
    if (mode === "hang") {
      await new Promise(r => signal?.addEventListener("abort", r));
      return { code: -1, stderr: "killed" };
    }
    writeFileSync(out, Buffer.alloc(1000));
    if (mode === "fail") return { code: 1, stderr: "ERROR: Video unavailable" };
    return { code: 0, stderr: "" };
  };
  return { run, calls };
}

function cache(mode: Mode = "ok", maxBytes = 1e9) {
  const dir = mkdtempSync(join(tmpdir(), "videos-"));
  const yt = fakeYtDlp(mode);
  return {
    dir,
    yt,
    cache: new YtDlpCache({ dir, bin: "yt-dlp", maxBytes, run: yt.run }),
  };
}

const statMtime = (path: string) => statSync(path).mtimeMs;

const listing = (dir: string) => readdirSync(dir).filter(n => n !== ".partial");

describe("YtDlpCache", () => {
  it("downloads once, finds cached files, prunes to its cap and clears", async () => {
    const { dir, yt, cache: c } = cache("ok", 1500);
    await c.probe();
    expect(c.available).toBe(true);
    expect(yt.calls.some(call => call.includes("-U"))).toBe(false);
    const [a, b] = await Promise.all([c.fetch(ID), c.fetch(ID)]);
    expect(a).toBe(`${ID}.mp4`);
    expect(b).toBe(a);
    const downloads = yt.calls.filter(call => call.includes("--no-playlist"));
    expect(downloads).toHaveLength(1);
    expect(downloads[0]).toEqual(
      expect.arrayContaining([
        "--ignore-config",
        "--no-cache-dir",
        "--js-runtimes",
        `node:${process.execPath}`,
        "b[ext=mp4]/b",
      ])
    );
    // One copy is never bigger than the cap.
    expect(downloads[0][downloads[0].indexOf("--max-filesize") + 1]).toBe(
      "1500"
    );
    expect(await c.fetch(ID)).toBe(a);
    expect(c.path(a)).toBe(join(dir, a));
    expect(c.path("../etc.mp4")).toBeNull();
    expect(c.bytes).toBe(1000);

    await c.fetch(OTHER); // over the cap: the older file goes first
    expect(listing(dir)).toEqual([`${OTHER}.mp4`]);
    c.clear();
    expect(readdirSync(dir)).toEqual([]);
    expect(c.bytes).toBe(0);
    await expect(c.fetch("not an id")).rejects.toThrow();
  });

  it("leaves nothing behind when yt-dlp fails, so it isn't served later", async () => {
    const { dir, cache: c } = cache("fail");
    await expect(c.fetch(ID)).rejects.toThrow("Video unavailable");
    expect(listing(dir)).toEqual([]);
    expect(readdirSync(join(dir, ".partial"))).toEqual([]);
    expect(c.path(`${ID}.mp4`)).toBeNull();
    expect(c.bytes).toBe(0);
  });

  it("runs one download at a time: a new one, cancel or clear stops it", async () => {
    const { dir, yt, cache: c } = cache("hang");
    const first = c.fetch(ID);
    await new Promise(r => setTimeout(r, 0));
    const out = yt.calls.at(-1)!;
    const work = dirname(out[out.indexOf("-o") + 1]);
    expect(readdirSync(work)).toEqual([`${ID}.mp4.part`]);
    const second = c.fetch(OTHER); // a different song: the first is cancelled
    await expect(first).rejects.toThrow("cancelled");
    c.clear();
    await expect(second).rejects.toThrow("cancelled");
    expect(readdirSync(dir)).toEqual([]);

    const third = c.fetch(ID);
    c.cancel();
    await expect(third).rejects.toThrow("cancelled");
    expect(listing(dir)).toEqual([]);
  });

  it("is unavailable when yt-dlp is too old for the JS runtime option", async () => {
    const dir = mkdtempSync(join(tmpdir(), "videos-"));
    const logs: string[] = [];
    const run: Run = async (_bin, args) => ({
      code: args.includes("--js-runtimes") ? 2 : 0,
      stderr: "",
    });
    const old = new YtDlpCache({
      dir,
      bin: "yt-dlp",
      maxBytes: 1,
      run,
      log: m => logs.push(m),
    });
    await old.probe();
    expect(old.available).toBe(false);
    expect(logs.join()).toMatch(/too old/);
  });

  it("runs commands without the server's secrets", async () => {
    process.env.SECRET_FOR_TEST = "hunter2";
    try {
      const dir = mkdtempSync(join(tmpdir(), "videos-"));
      const out = join(dir, "env");
      await runCommand("sh", ["-c", `env > "${out}"`], 5000);
      const env = readFileSync(out, "utf8");
      expect(env).not.toContain("hunter2");
      expect(env).toContain("PATH=");
    } finally {
      delete process.env.SECRET_FOR_TEST;
    }
  });

  it("is unavailable without yt-dlp, and a cancelled command is killed", async () => {
    const dir = mkdtempSync(join(tmpdir(), "videos-"));
    const missing = new YtDlpCache({ dir, bin: "no-such-yt-dlp", maxBytes: 1 });
    await missing.probe();
    expect(missing.available).toBe(false);
    expect((await runCommand("no-such-binary-x", [], 1000)).code).toBe(-1);
    const abort = new AbortController();
    const started = Date.now();
    const running = runCommand(
      "sh",
      ["-c", "sleep 30 & wait"],
      60_000,
      abort.signal
    );
    setTimeout(() => abort.abort(), 50);
    expect((await running).code).not.toBe(0);
    expect(Date.now() - started).toBeLessThan(5000);
  });

  it("keeps the most recently used copies, the ones in use and the download", () => {
    const { dir, cache: c } = cache();
    const ids = ["aaaaaaaaaaa", "bbbbbbbbbbb", "ccccccccccc", "ddddddddddd"];
    ids.forEach((id, i) => {
      writeFileSync(join(dir, `${id}.mp4`), Buffer.alloc(10));
      utimesSync(join(dir, `${id}.mp4`), 1000 + i, 1000 + i);
    });
    c.trim(1, ["aaaaaaaaaaa"]);
    expect(listing(dir).sort()).toEqual(["aaaaaaaaaaa.mp4", "ddddddddddd.mp4"]);
  });

  it("reports progress from yt-dlp's lines, and plays a cached copy as recent", async () => {
    const dir = mkdtempSync(join(tmpdir(), "videos-"));
    const run: Run = async (bin, args, _t, _s, onLine) => {
      if (bin === "ffmpeg") return { code: 1, stderr: "" };
      if (args.includes("--version")) return { code: 0, stderr: "" };
      onLine?.("[download]  50.0% of 10.00MiB at 1.00MiB/s ETA 00:05");
      const out = args[args.indexOf("-o") + 1].replace("%(ext)s", "mp4");
      writeFileSync(out, Buffer.alloc(10));
      return { code: 0, stderr: "" };
    };
    const c = new YtDlpCache({ dir, bin: "yt-dlp", maxBytes: 1e9, run });
    await c.probe();
    const seen: [string, number][] = [];
    c.onProgress((id, f) => seen.push([id, f]));
    const job = c.fetch(ID);
    expect(c.progressOf(ID)).toBe(0.5);
    expect(c.progressOf(OTHER)).toBeNull();
    await job;
    expect(seen).toEqual([[ID, 0.5]]);
    utimesSync(join(dir, `${ID}.mp4`), 1000, 1000);
    await c.fetch(ID);
    expect(Date.now() - statMtime(join(dir, `${ID}.mp4`))).toBeLessThan(60_000);
  });
});

describe("YtDlpCache in use", () => {
  it("never lets the size cap delete a copy in use, and rate-limits prefetches", async () => {
    const { dir, yt, cache: c } = cache("ok", 1500);
    await c.probe();
    writeFileSync(join(dir, `${OTHER}.mp4`), Buffer.alloc(1000));
    utimesSync(join(dir, `${OTHER}.mp4`), 1000, 1000);
    await c.fetch(ID, { keep: [OTHER], background: true });
    expect(listing(dir).sort()).toEqual([`${OTHER}.mp4`, `${ID}.mp4`].sort());
    const args = yt.calls.at(-1)!;
    expect(args).toContain("--limit-rate");
    // Without the keep list, the oldest copy goes to make room.
    const third = "CCCCCCCCCCC";
    await c.fetch(third);
    expect(listing(dir)).not.toContain(`${OTHER}.mp4`);
    expect(yt.calls.at(-1)).not.toContain("--limit-rate");
  });

  it("cancels only the named download", async () => {
    const { cache: c } = cache("hang");
    await c.probe();
    const job = c.fetch(ID);
    c.cancel(OTHER);
    expect(c.progressOf(ID)).toBe(0);
    c.cancel(ID);
    await expect(job).rejects.toThrow("cancelled");
  });
});

describe("progressTracker", () => {
  it("weighs the picture and the sound, and never goes back", () => {
    const seen: number[] = [];
    const track = progressTracker(true, f => seen.push(f));
    for (const line of [
      "[youtube] dQw4w9WgXcQ: Downloading webpage",
      "[download]  10.0% of 50MiB",
      "[download]  10.0% of 50MiB",
      "[download] 100% of 50MiB",
      "[download]   0.0% of 5MiB",
      "[download]  50.0% of 5MiB",
      "[download] 100.0% of 5MiB",
    ])
      track(line);
    expect(seen).toEqual([0.09, 0.9, 0.95, 1]);
  });

  it("counts a single file as the whole download", () => {
    const seen: number[] = [];
    const track = progressTracker(false, f => seen.push(f));
    track("[download]  42.7% of ~ 3.00MiB at 1MiB/s");
    expect(seen).toEqual([0.42]);
  });
});

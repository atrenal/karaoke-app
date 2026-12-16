// @vitest-environment node
import { EventEmitter } from "node:events";
import {
  mkdtempSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import type { Server } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  CATALOG_SEARCH,
  LOG_REPORT,
  ServerLogsSchema,
  redactSecrets,
} from "@karaoke/shared";
import { MOCK_CATALOG } from "../../packages/server/src/app.ts";
import {
  LogBook,
  logFilePath,
  teeConsole,
  watchCrashes,
} from "../../packages/server/src/diagnostics/log-book.ts";
import {
  LogFile,
  tailLines,
} from "../../packages/server/src/diagnostics/log-file.ts";
import { resetReportLimits } from "../../packages/server/src/http/logs.ts";
import { createHttpServer } from "../../packages/server/src/http/server.ts";

const TOKEN = "Ab3dEfGh1jKlMn0pQrStUvWxYz012345"; // 32 chars, like newToken()

let dir: string;
let server: Server | null = null;

beforeEach(() => {
  vi.unstubAllGlobals();
  resetReportLimits();
  dir = mkdtempSync(join(tmpdir(), "logs-"));
});

afterEach(async () => {
  if (server) await new Promise(r => server!.close(r));
  server = null;
  rmSync(dir, { recursive: true, force: true });
});

describe("redactSecrets", () => {
  it("hides values named like secrets and all-letter tokens", () => {
    expect(
      redactSecrets(
        "token=abc1 x-party-token: zz pin=1234 Authorization: Bearer a.b Cookie: s=1 spinning=3"
      )
    ).toBe(
      "token=[redacted] x-party-token: [redacted] pin=[redacted] Authorization: [redacted] Cookie: [redacted] spinning=3"
    );
    expect(redactSecrets("no YOUTUBE_API_KEY: guests can paste links")).toBe(
      "no YOUTUBE_API_KEY: guests can paste links"
    );
    expect(redactSecrets("AbcdefghijklmnopqrstuvwxyzABCDEFG")).toBe(
      "[redacted]"
    );
    // A commit hash is lowercase hex: it stays.
    expect(redactSecrets("a".repeat(40))).toBe("a".repeat(40));
  });

  it("hides tokens, PIN hashes and API keys, and keeps readable names", () => {
    const key = `AIza${"x".repeat(35)}`;
    const text = redactSecrets(
      `token ${TOKEN} hash scrypt$16384$8$1$abc$def key ${key} chunk node_modules_next_dist_compiled_react_dom_js`
    );
    expect(text).toBe(
      "token [redacted] hash [pin hash] key [api key] chunk node_modules_next_dist_compiled_react_dom_js"
    );
  });
});

describe("LogBook", () => {
  it("keeps the newest lines in memory, redacted and cut to size", () => {
    const book = new LogBook({ capacity: 2, now: () => 5 });
    book.record("info", "server", "one");
    book.record("warn", "server", `two ${TOKEN}`);
    book.record("error", "crash", "x".repeat(LOG_REPORT.messageMax + 10));
    const { entries, previousRun, startedAt } = book.report();
    expect(startedAt).toBe(5);
    expect(previousRun).toEqual([]);
    expect(entries.map(e => e.source)).toEqual(["server", "crash"]);
    expect(entries[0].message).toBe("two [redacted]");
    expect(entries[1].message).toHaveLength(LOG_REPORT.messageMax + 1);
  });

  it("keeps screens' reports apart, so a flood can't evict the server's lines", () => {
    const book = new LogBook({ reportCapacity: 3 });
    book.record("error", "crash", "real crash");
    for (let i = 0; i < 50; i++)
      book.recordReport("error", "phone", `spam ${i}`);
    const { entries, reports } = book.report();
    expect(entries.map(e => e.message)).toEqual(["real crash"]);
    expect(reports.map(e => e.message)).toEqual([
      "spam 47",
      "spam 48",
      "spam 49",
    ]);
  });

  it("strips terminal escapes and indents line breaks, so lines can't be forged", () => {
    const file = join(dir, "party.log");
    const book = new LogBook({ file });
    book.recordReport(
      "warn",
      "tv",
      "hi\u001b[31m red\r\n2026-01-01T00:00:00.000Z ERROR [crash] fake\u0007"
    );
    expect(book.report().reports[0].message).toBe(
      "hi red\n2026-01-01T00:00:00.000Z ERROR [crash] fake"
    );
    const lines = readFileSync(file, "utf8").split("\n");
    expect(lines[1]).toMatch(/WARN  \[tv\] hi red$/);
    expect(lines[2]).toBe("    | 2026-01-01T00:00:00.000Z ERROR [crash] fake");
  });

  it("reads back only the end of a big file", () => {
    const file = join(dir, "party.log");
    writeFileSync(file, "x".repeat(400 * 1024) + "\nlast line\n");
    expect(tailLines(file, 5)).toEqual(["last line"]);
    expect(tailLines(join(dir, "missing.log"), 5)).toEqual([]);
  });

  it("writes a file whose tail the next run shows as the previous run", () => {
    const file = join(dir, "sub", "party.log");
    const first = new LogBook({ file });
    first.record("error", "crash", "boom");
    const second = new LogBook({ file });
    const previous = second.report().previousRun;
    expect(statSync(file).mode & 0o777).toBe(0o600);
    expect(previous[0]).toMatch(/^--- started /);
    expect(previous[1]).toMatch(/ERROR \[crash\] boom$/);
    expect(readFileSync(file, "utf8").split("\n").filter(Boolean)).toHaveLength(
      3
    );
  });

  it("cuts the file to its newest half when it grows too big", () => {
    const file = join(dir, "party.log");
    writeFileSync(file, "old line\n".repeat(200));
    const book = new LogBook({ file, maxFileBytes: 1000 });
    book.record("info", "server", "newest");
    const text = readFileSync(file, "utf8");
    expect(text.length).toBeLessThan(1000);
    expect(text.trimEnd().endsWith("newest")).toBe(true);
  });

  it("never throws when the file can't be written", () => {
    // The "file" is a directory, so every append fails.
    const book = new LogBook({ file: dir });
    expect(() => book.record("info", "server", "still fine")).not.toThrow();
    expect(book.report().entries).toHaveLength(1);
  });

  it("stops writing the file after a failure instead of retrying every line", () => {
    // Over its cap, the next append shrinks first; a directory can't be read, so the
    // shrink fails, and the file is given up rather than retried on every line.
    const log = new LogFile(dir, 0);
    expect(log.working).toBe(true);
    log.append("one\n");
    expect(log.working).toBe(false);
    log.append("two\n");
    expect(log.working).toBe(false);
  });

  it("puts the file next to the database, and none for an in-memory one", () => {
    expect(logFilePath("data/karaoke.db")).toBe(join("data", "party.log"));
    expect(logFilePath(":memory:")).toBeNull();
  });
});

describe("console and crash capture", () => {
  it("copies console lines into the book and still prints them", () => {
    const book = new LogBook();
    const printed: unknown[][] = [];
    const target = {
      log: (...a: unknown[]) => printed.push(a),
      info: (...a: unknown[]) => printed.push(a),
      warn: (...a: unknown[]) => printed.push(a),
      error: (...a: unknown[]) => printed.push(a),
    };
    const undo = teeConsole(book, target);
    target.warn("[party] slow", 3);
    target.error(new Error("bad"));
    undo();
    target.log("not recorded");
    expect(printed).toHaveLength(3);
    const entries = book.report().entries;
    expect(entries.map(e => e.level)).toEqual(["warn", "error"]);
    expect(entries[0].message).toBe("[party] slow 3");
    expect(entries[1].message).toContain("Error: bad");
  });

  it("records an uncaught exception from the monitor event", () => {
    const book = new LogBook();
    const proc = new EventEmitter();
    watchCrashes(book, proc as never);
    proc.emit(
      "uncaughtExceptionMonitor",
      new Error("kaput"),
      "uncaughtException"
    );
    proc.emit("uncaughtExceptionMonitor", "plain", "unhandledRejection");
    const [crash, rejection] = book.report().entries;
    expect(crash).toMatchObject({ level: "error", source: "crash" });
    expect(crash.message).toMatch(/^uncaughtException: Error: kaput/);
    expect(rejection.message).toBe("unhandledRejection: plain");
  });
});

async function listen(book: LogBook) {
  server = createHttpServer({
    local: MOCK_CATALOG.search,
    logs: { book, isHost: token => token === TOKEN },
  });
  await new Promise<void>(r => server!.listen(0, r));
  return `http://localhost:${(server.address() as AddressInfo).port}${LOG_REPORT.path}`;
}

const post = (url: string, body: string) =>
  fetch(url, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body,
  });

describe("/api/logs", () => {
  it("gives the server's lines to the host only", async () => {
    const book = new LogBook();
    book.record("warn", "server", "hello");
    const url = await listen(book);
    expect((await fetch(url)).status).toBe(403);
    const wrong = await fetch(url, {
      headers: { [CATALOG_SEARCH.tokenHeader]: "nope" },
    });
    expect(wrong.status).toBe(403);
    const res = await fetch(url, {
      headers: { [CATALOG_SEARCH.tokenHeader]: TOKEN },
    });
    expect(res.status).toBe(200);
    const body = ServerLogsSchema.parse(await res.json());
    expect(body.entries[0].message).toBe("hello");
  });

  it("records a screen's report and refuses a bad one", async () => {
    const book = new LogBook();
    const url = await listen(book);
    const ok = await post(
      url,
      JSON.stringify({ screen: "tv", level: "error", message: "player died" })
    );
    expect(ok.status).toBe(204);
    expect((await post(url, "{not json")).status).toBe(400);
    expect(
      (await post(url, JSON.stringify({ screen: "fridge", level: "error" })))
        .status
    ).toBe(400);
    expect(book.report().reports).toEqual([
      expect.objectContaining({ source: "tv", message: "player died" }),
    ]);
  });

  it("refuses other sites, other content types and other methods", async () => {
    const book = new LogBook();
    const url = await listen(book);
    const body = JSON.stringify({ screen: "tv", level: "error", message: "m" });
    const crossSite = await fetch(url, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        origin: "http://evil.example",
      },
      body,
    });
    expect(crossSite.status).toBe(403);
    const form = await fetch(url, {
      method: "POST",
      headers: { "content-type": "text/plain" },
      body,
    });
    expect(form.status).toBe(415);
    expect((await fetch(url, { method: "DELETE" })).status).toBe(405);
    expect(book.report().reports).toEqual([]);
  });

  it("refuses an oversized body and too many reports a minute", async () => {
    const book = new LogBook();
    const url = await listen(book);
    const big = await post(url, "x".repeat(20_000)).catch(() => null);
    expect(big === null || big.status === 413).toBe(true);
    const report = JSON.stringify({
      screen: "phone",
      level: "warn",
      message: "m",
    });
    let limited = 0;
    for (let i = 0; i < LOG_REPORT.postsPerMinute + 2; i++) {
      if ((await post(url, report)).status === 429) limited++;
    }
    expect(limited).toBeGreaterThan(0);
  });
});

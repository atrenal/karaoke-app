import { act, fireEvent, render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { LOG_REPORT, type ServerLogs } from "@karaoke/shared";
import { CopyLogs } from "@/components/host/CopyLogs";
import { buildLogReport, copyText, fetchServerLogs } from "@/party/log-report";
import {
  clientLogEntries,
  installLogCapture,
  logConnection,
  logNotice,
  recordClientLog,
  resetClientLog,
} from "@/party/logs";
import { NOW, item, snapshot } from "./fixtures";
import { resetParty, setParty } from "./mockParty";

vi.mock("@/party/PartyProvider", () => import("./mockParty"));

const TOKEN = "Ab3dEfGh1jKlMn0pQrStUvWxYz012345";
const SERVER: ServerLogs = {
  startedAt: NOW,
  entries: [{ at: NOW, level: "error", source: "tv", message: "player died" }],
  previousRun: ["2023-11-14T22:00:00.000Z ERROR [crash] boom"],
};

function respond(body: unknown, status = 200) {
  return Promise.resolve(new Response(JSON.stringify(body), { status }));
}

function fakeWindow() {
  const listeners: Record<string, (e: unknown) => void> = {};
  const printed: unknown[][] = [];
  const fetch = vi.fn(() => respond(null));
  return {
    listeners,
    printed,
    fetch,
    win: {
      addEventListener: (type: string, fn: (e: unknown) => void) =>
        (listeners[type] = fn),
      console: {
        warn: (...a: unknown[]) => printed.push(a),
        error: (...a: unknown[]) => printed.push(a),
      },
      fetch,
    },
  };
}

beforeEach(() => {
  resetClientLog();
  resetParty();
});

describe("this screen's log", () => {
  it("captures page errors, rejections and console warnings, and reports them", () => {
    const fake = fakeWindow();
    installLogCapture("tv", fake.win as never);
    installLogCapture("tv", fake.win as never); // a second mount adds nothing
    fake.listeners.error({ error: new Error("kaput") });
    fake.listeners.error({
      message: "Script error",
      filename: "a.js",
      lineno: 3,
    });
    fake.listeners.unhandledrejection({ reason: { why: "nope" } });
    fake.win.console.warn("careful", TOKEN);
    recordClientLog("info", "Connected");
    const entries = clientLogEntries();
    expect(entries.map(e => e.level)).toEqual([
      "error",
      "error",
      "error",
      "warn",
      "info",
    ]);
    expect(entries[0].message).toContain("kaput");
    expect(entries[1].message).toBe("Script error (a.js:3)");
    expect(entries[2].message).toBe(
      'Unhandled promise rejection: {"why":"nope"}'
    );
    expect(entries[3].message).toBe("careful [redacted]");
    expect(entries.every(e => e.source === "tv")).toBe(true);
    expect(fake.printed).toHaveLength(1);
    // Errors and warnings go to the server; info stays on the device.
    expect(fake.fetch).toHaveBeenCalledTimes(4);
    const [path, init] = fake.fetch.mock.calls[0] as unknown as [
      string,
      RequestInit,
    ];
    expect(path).toBe(LOG_REPORT.path);
    expect(JSON.parse(String(init.body))).toMatchObject({
      screen: "tv",
      level: "error",
    });
  });

  it("notes party notices and lost connections once joined", () => {
    logNotice(null);
    logNotice("Wrong PIN");
    logConnection(false, "connecting");
    logConnection(false, "joined");
    logConnection(true, "joined");
    logConnection(true, "joined"); // unchanged: nothing new
    expect(clientLogEntries().map(e => `${e.level} ${e.message}`)).toEqual([
      "warn Notice: Wrong PIN",
      "warn Lost the connection",
      "info Connected",
    ]);
  });

  it("keeps only the newest lines", () => {
    for (let i = 0; i < LOG_REPORT.clientLines + 5; i++) {
      recordClientLog("info", `line ${i}`);
    }
    const entries = clientLogEntries();
    expect(entries).toHaveLength(LOG_REPORT.clientLines);
    expect(entries[0].message).toBe("line 5");
  });
});

describe("the report", () => {
  it("reads the server's lines with the token the server accepts", async () => {
    const fetchMock = vi.fn((_url: string, init: RequestInit) =>
      (init.headers as Record<string, string>)["x-party-token"] === TOKEN
        ? respond(SERVER)
        : respond({}, 403)
    );
    expect(await fetchServerLogs(["guest", TOKEN], fetchMock as never)).toEqual(
      SERVER
    );
    expect(await fetchServerLogs(["guest"], fetchMock as never)).toMatch(
      /isn't signed in as host/
    );
    const down = vi.fn(() => respond({}, 500));
    expect(await fetchServerLogs([TOKEN], down as never)).toMatch(/HTTP 500/);
    const offline = vi.fn(() => Promise.reject(new Error("offline")));
    expect(await fetchServerLogs([TOKEN], offline as never)).toMatch(/offline/);
  });

  it("holds the version, the room, both logs, and no tokens", () => {
    const text = buildLogReport({
      now: NOW,
      build: { version: "1.2.3", commit: "abc1234" },
      snapshot: snapshot({ currentItem: item(1) }),
      connected: true,
      server: SERVER,
      client: [
        { at: NOW, level: "warn", source: "admin", message: `x ${TOKEN}` },
      ],
      page: "/admin",
      userAgent: "test",
    });
    expect(text).toContain("Version: 1.2.3 · abc1234");
    expect(text).toMatch(/Room: [A-Z]{4}, phase/);
    expect(text).toContain("Playing: ");
    expect(text).toContain("[tv] player died");
    expect(text).toContain("== Before the last restart ==");
    expect(text).toContain("[crash] boom");
    expect(text).toContain("[admin] x [redacted]");
    expect(text).not.toContain(TOKEN);
  });

  it("says when it couldn't reach the server or the room", () => {
    const text = buildLogReport({
      now: NOW,
      build: null,
      snapshot: null,
      connected: false,
      server: "Couldn't read the server's logs (HTTP 500).",
      client: [],
      page: "/tv",
      userAgent: "test",
    });
    expect(text).toContain("Version: unknown");
    expect(text).toContain("Room: not connected");
    expect(text).toContain("HTTP 500");
    expect(text).toContain("(nothing)");
  });

  it("falls back to the textarea copy without the Clipboard API", async () => {
    const exec = vi.fn(() => true);
    Object.assign(document, { execCommand: exec });
    vi.stubGlobal("navigator", { ...navigator, clipboard: undefined });
    expect(await copyText("hello")).toBe(true);
    expect(exec).toHaveBeenCalledWith("copy");
    expect(document.querySelector("textarea")).toBeNull();
    vi.unstubAllGlobals();
  });
});

describe("CopyLogs button", () => {
  beforeEach(() => {
    vi.stubGlobal(
      "fetch",
      vi.fn((url: string) =>
        url === LOG_REPORT.path ? respond(SERVER) : respond({})
      )
    );
    setParty({ status: "joined", snapshot: snapshot() });
  });

  it("copies the report and says so", async () => {
    const copy = vi.fn(async () => true);
    render(<CopyLogs tokens={() => [TOKEN]} copy={copy} />);
    await act(async () => {
      fireEvent.click(screen.getByTestId("copy-logs-button"));
    });
    expect(copy).toHaveBeenCalledWith(
      expect.stringContaining("[tv] player died")
    );
    expect(screen.getByTestId("copy-logs-status")).toHaveTextContent(/Copied/);
  });

  it("points to Save .txt when the browser won't copy, and saves", async () => {
    const save = vi.fn();
    render(
      <CopyLogs
        dark
        tokens={() => [TOKEN]}
        copy={async () => false}
        save={save}
      />
    );
    await act(async () => {
      fireEvent.click(screen.getByTestId("copy-logs-button"));
    });
    expect(screen.getByTestId("copy-logs-status")).toHaveTextContent(
      /Save \.txt/
    );
    await act(async () => {
      fireEvent.click(screen.getByTestId("save-logs-button"));
    });
    expect(save).toHaveBeenCalledWith(
      expect.stringContaining("Karaoke Party log report"),
      expect.any(Number)
    );
    expect(screen.getByTestId("copy-logs-status")).toHaveTextContent(/Saved/);
  });
});

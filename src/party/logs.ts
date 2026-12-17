// This screen's own log: page errors, failed promises, console warnings and party
// notices, kept in a small ring for the host's "Copy logs" report. Errors and
// warnings are also sent to the server, so the report copied on the host's phone
// shows what broke on the TV.
import {
  LOG_REPORT,
  redactSecrets,
  type LogEntry,
  type LogLevel,
  type Screen,
} from "@karaoke/shared";
import { LogSender } from "./log-sender";

const ring: LogEntry[] = [];
let screen: Screen | null = null;
let sender: LogSender | null = null;
let wasConnected: boolean | null = null;
/** The last line as recorded, before any "(repeated N times)". */
let lastLine = { level: "", message: "", times: 0 };

function text(value: unknown): string {
  if (value instanceof Error)
    return value.stack ?? `${value.name}: ${value.message}`;
  if (typeof value === "string") return value;
  try {
    return JSON.stringify(value);
  } catch {
    return String(value);
  }
}

/** One message from console-style arguments, redacted and cut to size. */
export function logMessage(args: readonly unknown[]): string {
  const joined = redactSecrets(args.map(text).join(" "));
  return joined.length > LOG_REPORT.messageMax
    ? joined.slice(0, LOG_REPORT.messageMax)
    : joined;
}

/** Records one line; the same line again just counts up on the last entry. */
export function recordClientLog(level: LogLevel, ...args: unknown[]): void {
  const message = logMessage(args) || "(empty)";
  const last = ring[ring.length - 1];
  if (last && lastLine.level === level && lastLine.message === message) {
    lastLine.times += 1;
    last.message = `${message} (repeated ${lastLine.times} times)`;
    last.at = Date.now();
  } else {
    lastLine = { level, message, times: 1 };
    ring.push({ at: Date.now(), level, source: screen ?? "page", message });
    if (ring.length > LOG_REPORT.clientLines) ring.shift();
  }
  sender?.send(level, message);
}

/** A party notice the screen showed (an error from the server, a failed join). */
export function logNotice(notice: string | null): void {
  if (notice) recordClientLog("warn", "Notice:", notice);
}

/** The socket dropping or coming back, once the screen has joined. */
export function logConnection(connected: boolean, status: string): void {
  if (status !== "joined" || connected === wasConnected) return;
  wasConnected = connected;
  if (connected) recordClientLog("info", "Connected");
  else recordClientLog("warn", "Lost the connection");
}

export function clientLogEntries(): LogEntry[] {
  return [...ring];
}

/** Tests: forget everything, including the installed screen. */
export function resetClientLog(): void {
  ring.length = 0;
  screen = null;
  sender = null;
  wasConnected = null;
  lastLine = { level: "", message: "", times: 0 };
}

type CaptureWindow = Pick<Window, "addEventListener" | "setTimeout"> & {
  console: Pick<Console, "warn" | "error">;
  fetch: typeof fetch;
};

function wrapConsole(target: CaptureWindow["console"]): void {
  for (const level of ["warn", "error"] as const) {
    const print = target[level].bind(target);
    target[level] = (...args: unknown[]) => {
      print(...args);
      recordClientLog(level, ...args);
    };
  }
}

/**
 * Starts capturing for this page, once: later calls only update the screen name
 * (a page shows one screen, but React may mount its provider twice).
 */
export function installLogCapture(name: Screen, win: CaptureWindow = window) {
  const first = screen === null;
  screen = name;
  if (!first) return;
  sender = new LogSender(name, {
    fetch: win.fetch.bind(win),
    now: () => Date.now(),
    later: (ms, fn) => void win.setTimeout(fn, ms),
  });
  win.addEventListener("error", event => {
    const e = event as ErrorEvent;
    recordClientLog(
      "error",
      e.error ?? `${e.message} (${e.filename}:${e.lineno})`
    );
  });
  win.addEventListener("unhandledrejection", event => {
    recordClientLog(
      "error",
      "Unhandled promise rejection:",
      (event as PromiseRejectionEvent).reason
    );
  });
  wrapConsole(win.console);
}

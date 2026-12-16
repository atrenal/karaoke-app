// The server's recent log lines, for the host's "Copy logs" report. Its own lines
// and the screens' reports sit in separate rings, so a flood of reports can never
// evict a real server error or crash. Both are written to party.log (log-file.ts).
import { format } from "node:util";
import {
  LOG_REPORT,
  formatLogEntry,
  redactSecrets,
  sanitizeLogText,
  type LogEntry,
  type LogLevel,
  type Screen,
  type ServerLogs,
} from "@karaoke/shared";
import { LogFile, tailLines } from "./log-file.ts";

export { logFilePath } from "./log-file.ts";

export type LogBookOptions = {
  /** The log file, or null to keep lines in memory only (tests, in-memory db). */
  file?: string | null;
  /** The file is cut to its newest half past this size. */
  maxFileBytes?: number;
  capacity?: number;
  reportCapacity?: number;
  now?: () => number;
};

const DEFAULT_FILE_BYTES = 1024 * 1024;

/** One log message: control characters out, secrets hidden, cut to size. */
export function logText(message: string): string {
  const text = redactSecrets(sanitizeLogText(message));
  return text.length > LOG_REPORT.messageMax
    ? `${text.slice(0, LOG_REPORT.messageMax)}…`
    : text;
}

function push(ring: LogEntry[], entry: LogEntry, capacity: number): void {
  ring.push(entry);
  if (ring.length > capacity) ring.shift();
}

export class LogBook {
  readonly startedAt: number;
  private readonly lines: LogEntry[] = [];
  private readonly reports: LogEntry[] = [];
  private readonly capacity: number;
  private readonly reportCapacity: number;
  private readonly file: LogFile | null;
  private readonly now: () => number;
  private readonly previous: string[];

  constructor(options: LogBookOptions = {}) {
    this.now = options.now ?? Date.now;
    this.startedAt = this.now();
    this.capacity = options.capacity ?? LOG_REPORT.serverLines;
    this.reportCapacity = options.reportCapacity ?? LOG_REPORT.reportLines;
    const path = options.file ?? null;
    this.previous = path ? tailLines(path, LOG_REPORT.previousRunLines) : [];
    this.file = path
      ? new LogFile(path, options.maxFileBytes ?? DEFAULT_FILE_BYTES)
      : null;
    this.file?.append(
      `--- started ${new Date(this.startedAt).toISOString()} ---\n`
    );
  }

  /** One of the server's own lines ("server") or a crash ("crash"). */
  record(level: LogLevel, source: "server" | "crash", message: string): void {
    this.add(this.lines, this.capacity, level, source, message);
  }

  /** A screen's report (POST /api/logs). */
  recordReport(level: LogLevel, screen: Screen, message: string): void {
    this.add(this.reports, this.reportCapacity, level, screen, message);
  }

  report(): ServerLogs {
    return {
      startedAt: this.startedAt,
      entries: [...this.lines],
      reports: [...this.reports],
      previousRun: [...this.previous],
    };
  }

  private add(
    ring: LogEntry[],
    capacity: number,
    level: LogLevel,
    source: string,
    message: string
  ): void {
    const entry = { at: this.now(), level, source, message: logText(message) };
    push(ring, entry, capacity);
    this.file?.append(`${formatLogEntry(entry)}\n`);
  }
}

type ConsoleLike = Pick<Console, "log" | "info" | "warn" | "error">;

const CONSOLE_LEVELS = [
  ["log", "info"],
  ["info", "info"],
  ["warn", "warn"],
  ["error", "error"],
] as const;

/** Copies every console line into the book, still printing it. Returns an undo. */
export function teeConsole(book: LogBook, target: ConsoleLike = console) {
  const originals = CONSOLE_LEVELS.map(([method]) => target[method]);
  for (const [method, level] of CONSOLE_LEVELS) {
    const print = target[method].bind(target);
    target[method] = (...args: unknown[]) => {
      print(...args);
      book.record(level, "server", format(...args));
    };
  }
  return () => {
    CONSOLE_LEVELS.forEach(([method], i) => (target[method] = originals[i]));
  };
}

type ProcessLike = Pick<NodeJS.Process, "on">;

/**
 * Records an uncaught exception (or unhandled rejection) before Node exits. The
 * monitor event leaves Node's own crash behaviour alone.
 */
export function watchCrashes(book: LogBook, proc: ProcessLike = process) {
  proc.on("uncaughtExceptionMonitor", (error: unknown, origin: string) => {
    const detail =
      error instanceof Error ? (error.stack ?? error.message) : error;
    book.record("error", "crash", format(`${origin}:`, detail));
  });
}

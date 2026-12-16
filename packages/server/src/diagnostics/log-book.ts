// The server's recent log lines, for the host's "Copy logs" report. Lines stay in a
// ring in memory and, when a file is given, are appended to a capped log file next
// to the database, synchronously, so the lines before a crash survive the restart.
import {
  appendFileSync,
  existsSync,
  mkdirSync,
  readFileSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { dirname, join } from "node:path";
import { format } from "node:util";
import {
  LOG_REPORT,
  redactSecrets,
  type LogEntry,
  type LogLevel,
  type ServerLogs,
} from "@karaoke/shared";

export type LogBookOptions = {
  /** The log file, or null to keep lines in memory only (tests, in-memory db). */
  file?: string | null;
  /** The file is cut to its newest half past this size. */
  maxFileBytes?: number;
  capacity?: number;
  now?: () => number;
};

const DEFAULT_FILE_BYTES = 1024 * 1024;

/** party.log next to the database; none for an in-memory database. */
export function logFilePath(dbPath: string): string | null {
  if (dbPath === ":memory:" || dbPath.startsWith("file::memory:")) return null;
  return join(dirname(dbPath), "party.log");
}

/** One log message from console-style arguments, redacted and cut to size. */
export function logText(args: readonly unknown[]): string {
  const text = redactSecrets(format(...args));
  return text.length > LOG_REPORT.messageMax
    ? `${text.slice(0, LOG_REPORT.messageMax)}…`
    : text;
}

function fileLine(entry: LogEntry): string {
  const when = new Date(entry.at).toISOString();
  return `${when} ${entry.level.toUpperCase().padEnd(5)} [${entry.source}] ${entry.message}`;
}

/** The last `lines` lines of a file, or none when it can't be read. */
function tail(file: string, lines: number): string[] {
  try {
    const all = readFileSync(file, "utf8").split("\n").filter(Boolean);
    return all.slice(-lines);
  } catch {
    return [];
  }
}

export class LogBook {
  readonly startedAt: number;
  private readonly ring: LogEntry[] = [];
  private readonly capacity: number;
  private readonly file: string | null;
  private readonly maxFileBytes: number;
  private readonly now: () => number;
  private readonly previous: string[];
  private fileBytes = 0;

  constructor(options: LogBookOptions = {}) {
    this.now = options.now ?? Date.now;
    this.startedAt = this.now();
    this.capacity = options.capacity ?? LOG_REPORT.serverLines;
    this.file = options.file ?? null;
    this.maxFileBytes = options.maxFileBytes ?? DEFAULT_FILE_BYTES;
    this.previous = this.file
      ? tail(this.file, LOG_REPORT.previousRunLines)
      : [];
    if (this.file) this.openFile(this.file);
    this.write(`--- started ${new Date(this.startedAt).toISOString()} ---`);
  }

  record(level: LogLevel, source: string, message: string): void {
    const entry: LogEntry = {
      at: this.now(),
      level,
      source,
      message: logText([message]),
    };
    this.ring.push(entry);
    if (this.ring.length > this.capacity) this.ring.shift();
    this.write(fileLine(entry));
  }

  report(): ServerLogs {
    return {
      startedAt: this.startedAt,
      entries: [...this.ring],
      previousRun: [...this.previous],
    };
  }

  private openFile(file: string): void {
    try {
      mkdirSync(dirname(file), { recursive: true });
      if (existsSync(file)) this.fileBytes = statSync(file).size;
    } catch {
      // Logging is best-effort; write() tries again and gives up quietly.
    }
  }

  /** A failing disk must never take the party down with it. */
  private write(line: string): void {
    if (!this.file) return;
    try {
      if (this.fileBytes > this.maxFileBytes) this.shrink();
      const text = `${line}\n`;
      appendFileSync(this.file, text);
      this.fileBytes += Buffer.byteLength(text);
    } catch {
      // Logging is best-effort.
    }
  }

  private shrink(): void {
    const text = readFileSync(this.file!, "utf8");
    const kept = text.slice(Math.floor(text.length / 2));
    const fromLine = kept.slice(kept.indexOf("\n") + 1);
    writeFileSync(this.file!, fromLine);
    this.fileBytes = Buffer.byteLength(fromLine);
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

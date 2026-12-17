// party.log: the server's log lines on disk, next to the database, so the lines
// before a crash survive the restart. Appends are synchronous (a crash can't lose
// them), the file is cut to its newest half past its cap, and the first failure
// turns file logging off for the run, so a full disk never stalls every log line.
import {
  appendFileSync,
  closeSync,
  mkdirSync,
  openSync,
  readFileSync,
  readSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { dirname, join } from "node:path";

/** Only the owner reads the log: it names guests and songs. */
const FILE_MODE = 0o600;
/** The most read back at boot for the previous run's tail. */
const TAIL_BYTES = 256 * 1024;

/** party.log next to the database; none for an in-memory database. */
export function logFilePath(dbPath: string): string | null {
  if (dbPath === ":memory:" || dbPath.startsWith("file::memory:")) return null;
  return join(dirname(dbPath), "party.log");
}

/** The last `lines` lines of a file, reading at most its last 256 KB. */
export function tailLines(file: string, lines: number): string[] {
  let fd: number | null = null;
  try {
    const size = statSync(file).size;
    const length = Math.min(size, TAIL_BYTES);
    const buffer = Buffer.alloc(length);
    fd = openSync(file, "r");
    readSync(fd, buffer, 0, length, size - length);
    const text = buffer.toString("utf8");
    // A read that starts mid-file starts mid-line: drop that partial line.
    const whole = length < size ? text.slice(text.indexOf("\n") + 1) : text;
    return whole.split("\n").filter(Boolean).slice(-lines);
  } catch {
    return [];
  } finally {
    if (fd !== null) closeSync(fd);
  }
}

export class LogFile {
  private readonly path: string;
  private readonly maxBytes: number;
  private bytes = 0;
  private broken = false;

  constructor(path: string, maxBytes: number) {
    this.path = path;
    this.maxBytes = maxBytes;
    try {
      mkdirSync(dirname(path), { recursive: true });
      this.bytes = statSync(path).size;
    } catch {
      // A missing file is created by the first append.
    }
  }

  /** False once a write failed: the run logs to memory and the console only. */
  get working(): boolean {
    return !this.broken;
  }

  append(text: string): void {
    if (this.broken) return;
    try {
      if (this.bytes > this.maxBytes) this.shrink();
      appendFileSync(this.path, text, { mode: FILE_MODE });
      this.bytes += Buffer.byteLength(text);
    } catch {
      this.broken = true;
    }
  }

  private shrink(): void {
    const text = readFileSync(this.path, "utf8");
    const kept = text.slice(Math.floor(text.length / 2));
    const fromLine = kept.slice(kept.indexOf("\n") + 1);
    writeFileSync(this.path, fromLine, { mode: FILE_MODE });
    this.bytes = Buffer.byteLength(fromLine);
  }
}

// The log report: what GET/POST /api/logs carry. The host's "Copy logs" button
// builds one plain-text report from the server's lines and its own device's.
import { z } from "zod";

export const LOG_REPORT = {
  path: "/api/logs",
  /** Longest message kept, server or client; longer ones are cut. */
  messageMax: 2000,
  /** Lines the server keeps in memory, and lines each screen keeps. */
  serverLines: 500,
  clientLines: 200,
  /** Screens' reports the server keeps, apart from its own lines so spam can't evict them. */
  reportLines: 200,
  /** Lines of the previous run (read back from the log file) a report shows. */
  previousRunLines: 200,
  /** Client reports a device may send per minute; the rest are dropped. */
  postsPerMinute: 30,
  /** Client reports the server takes per minute from all devices together. */
  postsPerMinuteTotal: 120,
  /** Reports one screen sends per minute; it counts the rest and says so later. */
  screenPostsPerMinute: 10,
  /** A screen doesn't send the same message again within this window. */
  repeatWindowMs: 30_000,
} as const;

export const LOG_LEVELS = ["info", "warn", "error"] as const;
export const LogLevelSchema = z.enum(LOG_LEVELS);
export type LogLevel = z.infer<typeof LogLevelSchema>;

export const LogEntrySchema = z.object({
  /** Epoch ms. */
  at: z.number(),
  level: LogLevelSchema,
  /** Where it came from: "server", "crash", or the reporting screen ("tv", "phone", "admin"). */
  source: z.string().max(20),
  message: z.string(),
});
export type LogEntry = z.infer<typeof LogEntrySchema>;

/** Body of POST /api/logs: a screen reports one of its own errors. */
export const ClientLogSchema = z.object({
  screen: z.enum(["phone", "tv", "admin"]),
  level: LogLevelSchema,
  message: z.string().min(1).max(LOG_REPORT.messageMax),
});
export type ClientLog = z.infer<typeof ClientLogSchema>;

/** Answer of GET /api/logs (host token in the `x-party-token` header). */
export const ServerLogsSchema = z.object({
  startedAt: z.number(),
  entries: z.array(LogEntrySchema),
  /** What screens reported (POST /api/logs), kept apart from the server's own lines. */
  reports: z.array(LogEntrySchema),
  /** The tail of the log file as it stood when this run started: lines from before a restart or crash. */
  previousRun: z.array(z.string()),
});
export type ServerLogs = z.infer<typeof ServerLogsSchema>;

/** Both capitals and small letters: a long run like that is a random token, not a name. */
function looksRandom(word: string): boolean {
  return /[A-Z]/.test(word) && /[a-z]/.test(word);
}

/** `token=…`, `"apiKey": "…"`, `Cookie: …`, `Authorization: Bearer …` and the like. */
const NAMED_SECRET =
  /\b((?:[a-z]*[_-]?)?(?:token|secret|password|passwd|pin|cookie|authorization|api[_-]?key|key)["']?\s*[:=]\s*["']?)(?:bearer\s+|basic\s+)?([^\s"',;&]+)/gi;

/**
 * Hides secrets a log line might carry: scrypt PIN hashes, YouTube API keys, values
 * named like secrets (`token=`, `pin:`, `Cookie:`), and long random strings like
 * guest and host tokens (32+ URL-safe characters mixing capitals and small letters).
 * Long readable names (bundle chunks, file paths, commit hashes) stay.
 */
export function redactSecrets(text: string): string {
  return (
    text
      .replace(/scrypt\$[^\s"',]+/g, "[pin hash]")
      .replace(/AIza[0-9A-Za-z_-]{35}/g, "[api key]")
      // An env var's name and then a plain word is prose ("API_KEY: guests can…").
      .replace(NAMED_SECRET, (match, name: string, value: string) =>
        !/[a-z]/.test(name) && /^[a-z]+$/.test(value)
          ? match
          : `${name}[redacted]`
      )
      .replace(/[A-Za-z0-9_-]{32,}/g, word =>
        looksRandom(word) ? "[redacted]" : word
      )
  );
}

/**
 * Makes a message safe to write as log lines: drops terminal escapes and control
 * characters (keeping tabs and line breaks), so nobody can colour, overwrite or
 * hide text in the file or the report.
 */
export function sanitizeLogText(text: string): string {
  return text
    .replace(/\u001b\[[0-9;?]*[ -/]*[@-~]/g, "")
    .replace(/\r\n?/g, "\n")
    .replace(/[\u0000-\u0008\u000b-\u001f\u007f-\u009f]/g, "");
}

/**
 * One entry as text. A message's later lines are indented under a bar, so a line
 * break inside a message can never pass for an entry of its own (a fake [crash]).
 */
export function formatLogEntry(entry: LogEntry): string {
  const when = new Date(entry.at).toISOString();
  const [first, ...rest] = entry.message.split("\n");
  const head = `${when} ${entry.level.toUpperCase().padEnd(5)} [${entry.source}] ${first}`;
  return [head, ...rest.map(line => `    | ${line}`)].join("\n");
}

/** Hides the room code (anyone with it can join the party) in a shareable report. */
export function hideRoomCode(text: string, code: string | null): string {
  // Room codes are 4 capitals without I or O, so ordinary words after "room" stay.
  const named = text.replace(
    /([Rr]oom(?:\s+[Cc]ode)?[\s:=]+|[?&]room=)[A-HJ-NP-Z]{4}\b/g,
    "$1[room code]"
  );
  return code
    ? named.replace(new RegExp(`\\b${code}\\b`, "g"), "[room code]")
    : named;
}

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
  /** Lines of the previous run (read back from the log file) a report shows. */
  previousRunLines: 200,
  /** Client reports a device may send per minute; the rest are dropped. */
  postsPerMinute: 30,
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
  /** The tail of the log file as it stood when this run started: lines from before a restart or crash. */
  previousRun: z.array(z.string()),
});
export type ServerLogs = z.infer<typeof ServerLogsSchema>;

/** Random-looking: digits, capitals and small letters all appear in it. */
function looksRandom(word: string): boolean {
  return /\d/.test(word) && /[A-Z]/.test(word) && /[a-z]/.test(word);
}

/**
 * Hides secrets a log line might carry: scrypt PIN hashes, YouTube API keys, and
 * long random strings like guest and host tokens (32+ URL-safe characters).
 * Long readable names (bundle chunks, file paths) stay.
 */
export function redactSecrets(text: string): string {
  return text
    .replace(/scrypt\$[^\s"',]+/g, "[pin hash]")
    .replace(/AIza[0-9A-Za-z_-]{35}/g, "[api key]")
    .replace(/[A-Za-z0-9_-]{32,}/g, word =>
      looksRandom(word) ? "[redacted]" : word
    );
}

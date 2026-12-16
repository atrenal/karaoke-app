// The host's "Copy logs" report: one plain-text block with the version, a summary
// of the room, the server's recent lines and this device's, ready to paste into a
// text file or an issue.
import {
  CATALOG_SEARCH,
  CONTRACT_VERSION,
  LOG_REPORT,
  ServerLogsSchema,
  redactSecrets,
  type LogEntry,
  type RoomSnapshot,
  type ServerLogs,
} from "@karaoke/shared";
import type { BuildInfo } from "./useBuildInfo";

/** The server's lines, read with the first stored token the server accepts as host. */
export async function fetchServerLogs(
  tokens: readonly string[],
  fetchImpl: typeof fetch = fetch
): Promise<ServerLogs | string> {
  let status = 0;
  for (const token of tokens) {
    try {
      const res = await fetchImpl(LOG_REPORT.path, {
        cache: "no-store",
        headers: { [CATALOG_SEARCH.tokenHeader]: token },
      });
      status = res.status;
      if (res.ok) return ServerLogsSchema.parse(await res.json());
    } catch (error) {
      return `Couldn't read the server's logs: ${(error as Error).message}`;
    }
  }
  return status === 403 || tokens.length === 0
    ? "Couldn't read the server's logs: this device isn't signed in as host."
    : `Couldn't read the server's logs (HTTP ${status}).`;
}

function time(at: number): string {
  return new Date(at).toISOString();
}

export function formatEntry(entry: LogEntry): string {
  return `${time(entry.at)} ${entry.level.toUpperCase().padEnd(5)} [${entry.source}] ${entry.message}`;
}

function roomSummary(snapshot: RoomSnapshot | null): string[] {
  if (!snapshot) return ["Room: not connected"];
  const item = snapshot.currentItem;
  const playing = item
    ? `${item.track.title} (${item.track.id}), sung by ${item.singer.name}`
    : "nothing";
  const clock = snapshot.phase.clock;
  const paused = clock && clock.rate === 0 ? ", paused" : "";
  const waiting =
    snapshot.queue.scope === "full"
      ? snapshot.queue.items.length
      : snapshot.queue.total;
  return [
    `Room: ${snapshot.roomCode}, phase ${snapshot.phase.phase}${paused}, snapshot v${snapshot.version}`,
    `Playing: ${playing}`,
    `Screen: ${snapshot.you.screen}${snapshot.you.tvRole ? ` (${snapshot.you.tvRole} TV)` : ""}, video fallback ${snapshot.rules.videoFallback}${snapshot.download ? `, download ${JSON.stringify(snapshot.download)}` : ""}`,
    `Queue: ${waiting} waiting, ${snapshot.guests.filter(g => g.online).length} of ${snapshot.guests.length} guests online`,
  ];
}

export type ReportInput = {
  now: number;
  build: BuildInfo | null;
  snapshot: RoomSnapshot | null;
  connected: boolean;
  server: ServerLogs | string;
  client: readonly LogEntry[];
  page: string;
  userAgent: string;
};

function section(title: string, lines: readonly string[]): string[] {
  return ["", `== ${title} ==`, ...(lines.length ? lines : ["(nothing)"])];
}

function serverSections(server: ServerLogs | string): string[] {
  if (typeof server === "string") return section("Server log", [server]);
  return [
    ...section(
      `Server log (since ${time(server.startedAt)})`,
      server.entries.map(formatEntry)
    ),
    ...section("Before the last restart", server.previousRun),
  ];
}

/** The whole report, with any token-like strings hidden. */
export function buildLogReport(input: ReportInput): string {
  const lines = [
    "Karaoke Party log report",
    `Created: ${time(input.now)}`,
    `Version: ${input.build ? `${input.build.version} · ${input.build.commit}` : "unknown"}, contract ${CONTRACT_VERSION}`,
    `Page: ${input.page}`,
    `Browser: ${input.userAgent}`,
    `Socket: ${input.connected ? "connected" : "disconnected"}`,
    ...roomSummary(input.snapshot),
    ...serverSections(input.server),
    ...section("This device", input.client.map(formatEntry)),
  ];
  return redactSecrets(lines.join("\n")) + "\n";
}

/**
 * Copies text. The Clipboard API needs a secure page (https or localhost); a party
 * on http://<lan-address> doesn't have it, so the old textarea copy is the fallback.
 */
export async function copyText(text: string, doc: Document = document) {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    const area = doc.createElement("textarea");
    area.value = text;
    area.setAttribute("readonly", "");
    area.style.position = "fixed";
    area.style.opacity = "0";
    doc.body.appendChild(area);
    area.select();
    const copied = doc.execCommand("copy");
    area.remove();
    return copied;
  }
}

/** Downloads the report as a .txt file named after the time it was made. */
export function saveText(text: string, now: number, doc: Document = document) {
  const url = URL.createObjectURL(new Blob([text], { type: "text/plain" }));
  const link = doc.createElement("a");
  link.href = url;
  link.download = `karaoke-logs-${time(now).replace(/[:.]/g, "-")}.txt`;
  doc.body.appendChild(link);
  link.click();
  link.remove();
  URL.revokeObjectURL(url);
}

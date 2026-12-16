"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import type { ServerLogs } from "@karaoke/shared";
import { storedPartyTokens } from "@/party/browser";
import {
  buildLogReport,
  copyText,
  fetchServerLogs,
  saveText,
} from "@/party/log-report";
import { clientLogEntries } from "@/party/logs";
import { useParty } from "@/party/PartyProvider";
import { useBuildInfo } from "@/party/useBuildInfo";

type Props = {
  dark?: boolean;
  /** Tests pass fakes; the page uses the browser's. */
  tokens?: () => string[];
  copy?: (text: string) => Promise<boolean>;
  save?: (text: string, now: number) => void;
};

const STATUS = {
  copied: "Copied. Paste it into a text file or a bug report.",
  saved: "Saved as a .txt file in your downloads.",
  failed: "This browser wouldn't copy. Use Save .txt instead.",
} as const;
type Status = keyof typeof STATUS | null;

/** How often the server's lines are fetched again while the button is on screen. */
const REFRESH_MS = 15_000;
const NOT_YET = "The server's logs hadn't loaded yet. Tap again in a moment.";

/**
 * The server's lines, fetched ahead of the tap and kept fresh: copying must happen
 * in the tap itself, with nothing awaited first, or Safari refuses it.
 */
function useServerLogs(tokens: () => string[]) {
  const [server, setServer] = useState<ServerLogs | string>(NOT_YET);
  const latest = useRef(tokens);
  latest.current = tokens;
  const refresh = useCallback(() => {
    void fetchServerLogs(latest.current()).then(setServer);
  }, []);
  useEffect(() => {
    refresh();
    const id = setInterval(refresh, REFRESH_MS);
    return () => clearInterval(id);
  }, [refresh]);
  return { server, refresh };
}

/**
 * Copy logs: one plain-text report of what went wrong (the server's recent lines,
 * every screen's errors, this device's own log and a summary of the room), for the
 * host to paste into a text file when something breaks or crashes.
 */
export function CopyLogs({
  dark = false,
  tokens = storedPartyTokens,
  copy = copyText,
  save = saveText,
}: Props) {
  const { state } = useParty();
  const build = useBuildInfo();
  const [status, setStatus] = useState<Status>(null);

  const { server, refresh } = useServerLogs(tokens);

  const report = (now: number) =>
    buildLogReport({
      now,
      build,
      snapshot: state.snapshot,
      connected: state.connected,
      server,
      client: clientLogEntries(),
      page: window.location.pathname,
      userAgent: navigator.userAgent,
    });
  const onCopy = () => {
    void copy(report(Date.now())).then(ok =>
      setStatus(ok ? "copied" : "failed")
    );
    refresh();
  };
  const onSave = () => {
    const now = Date.now();
    save(report(now), now);
    setStatus("saved");
    refresh();
  };

  const button = dark
    ? "bg-gray-700 text-white focus:ring-purple-400"
    : "bg-purple-100 text-purple-800 focus:ring-purple-500";
  return (
    <section
      data-testid="copy-logs"
      className={`space-y-3 rounded-lg p-4 ${dark ? "bg-gray-800 text-white" : "bg-white text-gray-900"}`}
    >
      <h2 className="font-semibold">Something broken?</h2>
      <p className={`text-sm ${dark ? "text-gray-300" : "text-gray-600"}`}>
        Copy the party&rsquo;s recent errors and crashes, from the server and
        every screen, to paste into a text file.
      </p>
      <div className="flex gap-2">
        <button
          type="button"
          data-testid="copy-logs-button"
          onClick={onCopy}
          className={`flex-1 rounded-lg px-3 py-2 font-medium focus:ring-2 ${button}`}
        >
          📋 Copy logs
        </button>
        <button
          type="button"
          data-testid="save-logs-button"
          onClick={onSave}
          className={`rounded-lg px-3 py-2 font-medium focus:ring-2 ${button}`}
        >
          Save .txt
        </button>
      </div>
      {status && (
        <p
          role="status"
          data-testid="copy-logs-status"
          className={`text-sm ${status === "failed" ? "text-red-500" : dark ? "text-green-300" : "text-green-700"}`}
        >
          {STATUS[status]}
        </p>
      )}
    </section>
  );
}

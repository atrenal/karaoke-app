"use client";

import { useEffect, useState } from "react";
import {
  CLIENT_EVENTS,
  type HistoryEntry,
  type RoomSnapshot,
} from "@karaoke/shared";
import type { PartyConnection } from "@/party/connection";
import { fetchPartyHistory } from "@/party/catalog";

type Props = {
  connection: PartyConnection;
  snapshot: RoomSnapshot;
  load?: () => Promise<{ entries: HistoryEntry[] }>;
};

const HOW: Record<HistoryEntry["status"], string> = {
  completed: "sung",
  "vote-skipped": "voted off",
  "host-skipped": "skipped",
  failed: "didn't play",
};

const BUTTON =
  "rounded-lg px-3 py-1 text-sm font-medium focus:ring-2 focus:ring-purple-500";

/** The songs this party has finished, refetched whenever another one ends. */
function useHistory(scoresVersion: number, load: Props["load"]) {
  const [entries, setEntries] = useState<HistoryEntry[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    let live = true;
    (load ?? (() => fetchPartyHistory()))()
      .then(page => {
        if (!live) return;
        setEntries(page.entries);
        setError(null);
      })
      .catch((e: Error) => live && setError(e.message));
    return () => {
      live = false;
    };
  }, [scoresVersion, load]);
  return { entries, error };
}

/**
 * Sung earlier: the host puts any finished song back in the queue for the same
 * singer, at its fair place or next. Moving it after that is the queue's job.
 */
export function QueueHistory({ connection, snapshot, load }: Props) {
  const { entries, error } = useHistory(snapshot.scoresVersion, load);
  const [reply, setReply] = useState<string | null>(null);
  const requeue = async (entry: HistoryEntry, next: boolean) => {
    const r = await connection.act(CLIENT_EVENTS.requeueSong, {
      queueItemId: entry.queueItemId,
      next,
    });
    setReply(r.ok ? `${entry.track.title} is back in the queue` : r.message);
  };
  return (
    <section
      data-testid="queue-history"
      className="space-y-2 rounded-lg bg-white p-4 text-gray-900"
    >
      <h2 className="font-semibold">Sung earlier</h2>
      {(error || reply) && (
        <p role="status" className="text-sm text-gray-600">
          {error ?? reply}
        </p>
      )}
      {entries?.length === 0 && (
        <p data-testid="queue-history-empty" className="text-sm text-gray-500">
          Finished songs show up here.
        </p>
      )}
      <ul className="divide-y divide-gray-100">
        {entries?.map(entry => (
          <li
            key={entry.queueItemId}
            data-testid="history-row"
            className="flex items-center gap-2 py-2"
          >
            <div className="min-w-0 flex-1">
              <p className="truncate font-medium">{entry.track.title}</p>
              <p className="truncate text-sm text-gray-600">
                {entry.singer.avatarEmoji} {entry.singer.name} ·{" "}
                {entry.rating
                  ? `${entry.rating.grade} ${entry.rating.score}`
                  : HOW[entry.status]}
              </p>
            </div>
            <button
              type="button"
              data-testid="requeue-button"
              onClick={() => requeue(entry, false)}
              className={`${BUTTON} bg-purple-100 text-purple-800`}
            >
              Queue again
            </button>
            <button
              type="button"
              data-testid="requeue-next-button"
              onClick={() => requeue(entry, true)}
              className={`${BUTTON} bg-purple-600 text-white`}
            >
              Play next
            </button>
          </li>
        ))}
      </ul>
    </section>
  );
}
